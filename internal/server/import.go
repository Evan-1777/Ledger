package server

import (
	"bytes"
	"context"
	"encoding/csv"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
)

const maxImportCSVBytes = 5 << 20 // 5 MiB

type CSVImportError struct {
	Row    int    `json:"row"`
	Reason string `json:"reason"`
}

type CSVImportPreviewRow struct {
	Row           int     `json:"row"`
	TransactedAt  string  `json:"transacted_at"`
	Type          string  `json:"type"`
	Amount        float64 `json:"amount"`
	RefundAmount  float64 `json:"refund_amount"`
	Fee           float64 `json:"fee"`
	Category      string  `json:"category"`
	Tag           string  `json:"tag"`
	PaymentMethod string  `json:"payment_method"`
	SourceMethod  string  `json:"source_method,omitempty"`
	Description   string  `json:"description"`
}

type CSVImportResponse struct {
	DryRun            bool                  `json:"dry_run"`
	TotalRows         int                   `json:"total_rows"`
	ValidRows         int                   `json:"valid_rows"`
	Imported          int                   `json:"imported"`
	SkippedRows       int                   `json:"skipped_rows"`
	CreatedCategories []string              `json:"created_categories"`
	CreatedTags       []string              `json:"created_tags"`
	Errors            []CSVImportError      `json:"errors"`
	Preview           []CSVImportPreviewRow `json:"preview"`
}

type parsedCSVTx struct {
	rowNum       int
	txType       string
	amountCents  int64 // signed cents
	refundCents  int64 // positive cents
	feeCents     int64 // positive cents
	catName      string
	tagName      string
	pmName       string
	sourcePmName string
	description  string
	transactedAt string
}

func normalizeHeaderKey(h string) string {
	h = strings.TrimSpace(strings.TrimPrefix(h, "\uFEFF"))
	h = strings.ToLower(h)
	switch h {
	case "交易时间", "时间", "日期", "transacted_at", "date", "time":
		return "time"
	case "类型", "收支类型", "type":
		return "type"
	case "金额(元)", "金额", "amount":
		return "amount"
	case "退款金额(元)", "退款金额", "refund", "refund_amount":
		return "refund"
	case "手续费(元)", "手续费", "fee":
		return "fee"
	case "分类", "消费分类", "category":
		return "category"
	case "细分标签", "标签", "tag":
		return "tag"
	case "支付渠道", "渠道", "账户", "payment_method", "account":
		return "pm"
	case "来源渠道", "转出渠道", "source_payment_method", "source":
		return "source_pm"
	case "备注", "说明", "用途", "描述", "description", "note":
		return "description"
	default:
		return ""
	}
}

func parseImportTime(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nowFunc().UTC().Format(time.RFC3339), nil
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC().Format(time.RFC3339), nil
	}
	layouts := []string{
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006/01/02 15:04:05",
		"2006/01/02 15:04",
		"2006-01-02",
		"2006/01/02",
	}
	for _, layout := range layouts {
		if t, err := time.ParseInLocation(layout, s, time.Local); err == nil {
			return t.UTC().Format(time.RFC3339), nil
		}
	}
	return "", fmt.Errorf("无法解析时间 %q", raw)
}

func parseImportType(raw string, signedAmt float64) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	switch s {
	case "支出", "expense":
		return "expense", nil
	case "收入", "income":
		return "income", nil
	case "转账", "transfer":
		return "transfer", nil
	case "还款", "repayment":
		return "repayment", nil
	case "":
		if signedAmt < 0 {
			return "expense", nil
		}
		return "income", nil
	default:
		return "", fmt.Errorf("不支持的交易类型 %q", raw)
	}
}

func parseAmountField(raw string) (float64, error) {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "¥")
	s = strings.TrimPrefix(s, "￥")
	s = strings.ReplaceAll(s, ",", "")
	if s == "" {
		return 0, nil
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || math.Abs(v) > maxAmountYuan {
		return 0, fmt.Errorf("无效金额 %q", raw)
	}
	return v, nil
}

func (s *Server) handleImportTransactionsCSV(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	dryRun := r.URL.Query().Get("dry_run") == "1" || strings.EqualFold(r.URL.Query().Get("dry_run"), "true")

	rawBytes, err := io.ReadAll(io.LimitReader(r.Body, maxImportCSVBytes+1))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "failed to read request body")
		return
	}
	if len(rawBytes) > maxImportCSVBytes {
		writeJSONError(w, http.StatusBadRequest, "csv file exceeds 5MB limit")
		return
	}
	rawBytes = bytes.TrimPrefix(rawBytes, []byte{0xEF, 0xBB, 0xBF})
	if len(bytes.TrimSpace(rawBytes)) == 0 {
		writeJSONError(w, http.StatusBadRequest, "empty csv content")
		return
	}

	reader := csv.NewReader(bytes.NewReader(rawBytes))
	reader.FieldsPerRecord = -1
	reader.LazyQuotes = true

	records, err := reader.ReadAll()
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid csv format")
		return
	}
	if len(records) < 2 {
		writeJSONError(w, http.StatusBadRequest, "csv must contain a header row and at least one data row")
		return
	}

	colIdx := make(map[string]int)
	for i, h := range records[0] {
		if key := normalizeHeaderKey(h); key != "" {
			if _, exists := colIdx[key]; !exists {
				colIdx[key] = i
			}
		}
	}
	if _, ok := colIdx["amount"]; !ok {
		writeJSONError(w, http.StatusBadRequest, "csv header missing amount column (金额 / 金额(元) / amount)")
		return
	}

	cell := func(row []string, key string) string {
		idx, ok := colIdx[key]
		if !ok || idx >= len(row) {
			return ""
		}
		return strings.TrimSpace(row[idx])
	}

	// Load lookup maps for payment methods, categories, tags, and system categories.
	pmByName, assetPMs, firstAssetPM, firstLiabPM, err := s.loadImportPaymentMethods(ctx)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to load payment methods")
		return
	}
	if firstAssetPM.id == 0 {
		writeJSONError(w, http.StatusBadRequest, "请先在设置中创建至少一个资产支付渠道")
		return
	}
	catByKey, tagByKey, sysRepay, sysTransfer, err := s.loadImportCategoriesAndTags(ctx)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to load categories")
		return
	}

	parsed := make([]parsedCSVTx, 0, len(records)-1)
	errs := make([]CSVImportError, 0)
	preview := make([]CSVImportPreviewRow, 0, 10)
	pendingCats := make(map[string]string) // key -> display name
	pendingTags := make(map[string]string) // key -> display name

	totalRows := 0
	for i := 1; i < len(records); i++ {
		row := records[i]
		// Skip completely empty rows
		allEmpty := true
		for _, v := range row {
			if strings.TrimSpace(v) != "" {
				allEmpty = false
				break
			}
		}
		if allEmpty {
			continue
		}
		totalRows++
		rowNum := i + 1

		amtRaw := cell(row, "amount")
		amtFloat, err := parseAmountField(amtRaw)
		if err != nil || amtFloat == 0 {
			errs = append(errs, CSVImportError{Row: rowNum, Reason: fmt.Sprintf("金额无效或为 0（%q）", amtRaw)})
			continue
		}

		txType, err := parseImportType(cell(row, "type"), amtFloat)
		if err != nil {
			errs = append(errs, CSVImportError{Row: rowNum, Reason: err.Error()})
			continue
		}

		transactedAt, err := parseImportTime(cell(row, "time"))
		if err != nil {
			errs = append(errs, CSVImportError{Row: rowNum, Reason: err.Error()})
			continue
		}

		refundFloat, err := parseAmountField(cell(row, "refund"))
		if err != nil || refundFloat < 0 {
			errs = append(errs, CSVImportError{Row: rowNum, Reason: "退款金额无效"})
			continue
		}
		feeFloat, err := parseAmountField(cell(row, "fee"))
		if err != nil || feeFloat < 0 {
			errs = append(errs, CSVImportError{Row: rowNum, Reason: "手续费金额无效"})
			continue
		}

		absCents := int64(math.Round(math.Abs(amtFloat) * 100))
		if absCents <= 0 {
			errs = append(errs, CSVImportError{Row: rowNum, Reason: "金额过小"})
			continue
		}
		signedCents := absCents
		if txType == "expense" {
			signedCents = -absCents
		}
		refundCents := int64(math.Round(refundFloat * 100))
		if refundCents > absCents {
			refundCents = absCents
		}
		if txType != "expense" && txType != "income" {
			refundCents = 0
		}
		feeCents := int64(math.Round(feeFloat * 100))
		if txType != "transfer" {
			feeCents = 0
		}

		pmName := cell(row, "pm")
		sourcePmName := cell(row, "source_pm")
		if txType == "repayment" {
			if pmName == "" || pmByName[strings.ToLower(pmName)].chType != "liability" {
				if firstLiabPM.id == 0 {
					errs = append(errs, CSVImportError{Row: rowNum, Reason: "还款记录缺少负债渠道"})
					continue
				}
				pmName = firstLiabPM.name
			}
			if sourcePmName != "" {
				if src, ok := pmByName[strings.ToLower(sourcePmName)]; !ok || src.chType != "asset" {
					sourcePmName = firstAssetPM.name
				}
			}
		} else if txType == "transfer" {
			if pmName == "" || pmByName[strings.ToLower(pmName)].chType != "asset" {
				pmName = firstAssetPM.name
			}
			src, ok := pmByName[strings.ToLower(sourcePmName)]
			if !ok || src.chType != "asset" || strings.EqualFold(src.name, pmName) {
				// Pick a distinct asset channel deterministically by sort_order/id.
				foundAlt := false
				for _, cand := range assetPMs {
					if !strings.EqualFold(cand.name, pmName) {
						sourcePmName = cand.name
						foundAlt = true
						break
					}
				}
				if !foundAlt {
					errs = append(errs, CSVImportError{Row: rowNum, Reason: "转账记录需要两个不同的资产渠道"})
					continue
				}
			}
		} else {
			if pmName == "" {
				pmName = firstAssetPM.name
			} else if _, ok := pmByName[strings.ToLower(pmName)]; !ok {
				pmName = firstAssetPM.name
			}
			sourcePmName = ""
		}

		catName := cell(row, "category")
		tagName := cell(row, "tag")
		if txType == "transfer" {
			catName = sysTransfer.catName
			tagName = sysTransfer.tagName
		} else if txType == "repayment" {
			catName = sysRepay.catName
			tagName = sysRepay.tagName
		} else {
			if catName == "" {
				if txType == "income" {
					catName = "其他收入"
				} else {
					catName = "其他支出"
				}
			}
			if tagName == "" {
				tagName = "默认"
			}
			cKey := txType + "|" + strings.ToLower(catName)
			if _, exists := catByKey[cKey]; !exists {
				pendingCats[cKey] = catName
			}
			tKey := cKey + "|" + strings.ToLower(tagName)
			if _, exists := tagByKey[tKey]; !exists {
				pendingTags[tKey] = catName + " / " + tagName
			}
		}

		desc := cell(row, "description")
		if desc == "" {
			if tagName != "" && tagName != "默认" {
				desc = tagName
			} else if catName != "" {
				desc = catName
			} else {
				desc = txTypeLabelCN(txType)
			}
		}

		item := parsedCSVTx{
			rowNum:       rowNum,
			txType:       txType,
			amountCents:  signedCents,
			refundCents:  refundCents,
			feeCents:     feeCents,
			catName:      catName,
			tagName:      tagName,
			pmName:       pmName,
			sourcePmName: sourcePmName,
			description:  desc,
			transactedAt: transactedAt,
		}
		parsed = append(parsed, item)

		if len(preview) < 8 {
			preview = append(preview, CSVImportPreviewRow{
				Row:           rowNum,
				TransactedAt:  transactedAt,
				Type:          txType,
				Amount:        float64(signedCents) / 100.0,
				RefundAmount:  float64(refundCents) / 100.0,
				Fee:           float64(feeCents) / 100.0,
				Category:      catName,
				Tag:           tagName,
				PaymentMethod: pmName,
				SourceMethod:  sourcePmName,
				Description:   desc,
			})
		}
	}

	createdCats := make([]string, 0, len(pendingCats))
	for _, name := range pendingCats {
		createdCats = append(createdCats, name)
	}
	sort.Strings(createdCats)
	createdTags := make([]string, 0, len(pendingTags))
	for _, name := range pendingTags {
		createdTags = append(createdTags, name)
	}
	sort.Strings(createdTags)

	resp := CSVImportResponse{
		DryRun:            dryRun,
		TotalRows:         totalRows,
		ValidRows:         len(parsed),
		Imported:          0,
		SkippedRows:       len(errs),
		CreatedCategories: createdCats,
		CreatedTags:       createdTags,
		Errors:            errs,
		Preview:           preview,
	}

	if dryRun || len(parsed) == 0 {
		writeJSON(w, http.StatusOK, resp)
		return
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to begin import transaction")
		return
	}
	defer tx.Rollback()

	for _, item := range parsed {
		var catID, tagID int64
		if item.txType == "transfer" {
			catID, tagID = sysTransfer.catID, sysTransfer.tagID
		} else if item.txType == "repayment" {
			catID, tagID = sysRepay.catID, sysRepay.tagID
		} else {
			cKey := item.txType + "|" + strings.ToLower(item.catName)
			var ok bool
			catID, ok = catByKey[cKey]
			if !ok {
				// Avoid UNIQUE(name) collision if same name exists in another type
				var existingID int64
				if err := tx.QueryRowContext(ctx, `SELECT id FROM categories WHERE LOWER(name) = LOWER(?) AND type = ?`, item.catName, item.txType).Scan(&existingID); err == nil {
					catID = existingID
				} else {
					res, err := tx.ExecContext(ctx, `INSERT INTO categories (name, type, exclude_from_stats, sort_order) VALUES (?, ?, 0, 99)`, item.catName, item.txType)
					if err != nil {
						writeHandlerErr(w, err, "failed to create category during import")
						return
					}
					catID, _ = res.LastInsertId()
				}
				catByKey[cKey] = catID
			}

			tKey := cKey + "|" + strings.ToLower(item.tagName)
			tagID, ok = tagByKey[tKey]
			if !ok {
				var existingTagID int64
				if err := tx.QueryRowContext(ctx, `SELECT id FROM tags WHERE category_id = ? AND LOWER(name) = LOWER(?)`, catID, item.tagName).Scan(&existingTagID); err == nil {
					tagID = existingTagID
				} else {
					res, err := tx.ExecContext(ctx, `INSERT INTO tags (category_id, name, sort_order) VALUES (?, ?, 99)`, catID, item.tagName)
					if err != nil {
						writeHandlerErr(w, err, "failed to create tag during import")
						return
					}
					tagID, _ = res.LastInsertId()
				}
				tagByKey[tKey] = tagID
			}
		}

		pmID := pmByName[strings.ToLower(item.pmName)].id
		var sourcePMID any = nil
		if item.sourcePmName != "" {
			if src, ok := pmByName[strings.ToLower(item.sourcePmName)]; ok {
				sourcePMID = src.id
			}
		}
		var refundedAt any = nil
		if item.refundCents > 0 {
			refundedAt = item.transactedAt
		}

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO transactions (
				type, amount_cents, fee_cents, refund_amount_cents, refunded_at,
				description, payment_method_id, source_payment_method_id,
				category_id, tag_id, transacted_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, item.txType, item.amountCents, item.feeCents, item.refundCents, refundedAt,
			item.description, pmID, sourcePMID, catID, tagID, item.transactedAt); err != nil {
			writeHandlerErr(w, err, fmt.Sprintf("failed to import row %d", item.rowNum))
			return
		}
		resp.Imported++
	}

	if err := tx.Commit(); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "failed to commit imported transactions")
		return
	}

	writeJSON(w, http.StatusOK, resp)
}

type importPM struct {
	id     int64
	name   string
	chType string
}

type importSysCat struct {
	catID   int64
	catName string
	tagID   int64
	tagName string
}

func (s *Server) loadImportPaymentMethods(ctx context.Context) (map[string]importPM, []importPM, importPM, importPM, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, type FROM payment_methods ORDER BY sort_order ASC, id ASC`)
	if err != nil {
		return nil, nil, importPM{}, importPM{}, err
	}
	defer rows.Close()

	byName := make(map[string]importPM)
	assetPMs := make([]importPM, 0)
	var firstAsset, firstLiab importPM
	for rows.Next() {
		var pm importPM
		if err := rows.Scan(&pm.id, &pm.name, &pm.chType); err != nil {
			return nil, nil, importPM{}, importPM{}, err
		}
		byName[strings.ToLower(pm.name)] = pm
		if pm.chType == "liability" {
			if firstLiab.id == 0 {
				firstLiab = pm
			}
		} else {
			assetPMs = append(assetPMs, pm)
			if firstAsset.id == 0 {
				firstAsset = pm
			}
		}
	}
	return byName, assetPMs, firstAsset, firstLiab, rows.Err()
}

func (s *Server) loadImportCategoriesAndTags(ctx context.Context) (map[string]int64, map[string]int64, importSysCat, importSysCat, error) {
	catByKey := make(map[string]int64)
	catByID := make(map[int64]struct{ typ, name string })

	cRows, err := s.db.QueryContext(ctx, `SELECT id, name, type FROM categories`)
	if err != nil {
		return nil, nil, importSysCat{}, importSysCat{}, err
	}
	for cRows.Next() {
		var id int64
		var name, typ string
		if err := cRows.Scan(&id, &name, &typ); err != nil {
			cRows.Close()
			return nil, nil, importSysCat{}, importSysCat{}, err
		}
		catByKey[typ+"|"+strings.ToLower(name)] = id
		catByID[id] = struct{ typ, name string }{typ: typ, name: name}
	}
	if err := cRows.Err(); err != nil {
		cRows.Close()
		return nil, nil, importSysCat{}, importSysCat{}, err
	}
	cRows.Close()

	tagByKey := make(map[string]int64)
	tagNameByID := make(map[int64]string)
	tRows, err := s.db.QueryContext(ctx, `SELECT id, category_id, name FROM tags`)
	if err != nil {
		return nil, nil, importSysCat{}, importSysCat{}, err
	}
	for tRows.Next() {
		var id, catID int64
		var name string
		if err := tRows.Scan(&id, &catID, &name); err != nil {
			tRows.Close()
			return nil, nil, importSysCat{}, importSysCat{}, err
		}
		tagNameByID[id] = name
		if c, ok := catByID[catID]; ok {
			tagByKey[c.typ+"|"+strings.ToLower(c.name)+"|"+strings.ToLower(name)] = id
		}
	}
	if err := tRows.Err(); err != nil {
		tRows.Close()
		return nil, nil, importSysCat{}, importSysCat{}, err
	}
	tRows.Close()

	readSys := func(catKey, tagKey string) importSysCat {
		var cid, tid int64
		_ = s.db.QueryRowContext(ctx, `SELECT CAST(value AS INTEGER) FROM system_meta WHERE key = ?`, catKey).Scan(&cid)
		_ = s.db.QueryRowContext(ctx, `SELECT CAST(value AS INTEGER) FROM system_meta WHERE key = ?`, tagKey).Scan(&tid)
		return importSysCat{
			catID:   cid,
			catName: catByID[cid].name,
			tagID:   tid,
			tagName: tagNameByID[tid],
		}
	}
	sysRepay := readSys("system_category_repayment_id", "system_tag_repayment_id")
	sysTransfer := readSys("system_category_transfer_id", "system_tag_transfer_id")
	return catByKey, tagByKey, sysRepay, sysTransfer, nil
}
