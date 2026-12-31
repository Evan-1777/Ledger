package mobilebar

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/egoist/mygo"
)

const pluginID = "statusbar_scrim"

var callMu sync.Mutex

// SetScrim updates the Android system-bar scrim overlays through the native MyGo plugin.
// Calls are serialized to avoid out-of-order updates during rapid overlay transitions.
func SetScrim(ctx context.Context, topARGB, bottomARGB uint32, animate bool) error {
	plugin := mygo.Native(pluginID)
	if !plugin.Available() {
		return nil
	}

	callMu.Lock()
	defer callMu.Unlock()

	callCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	err := plugin.Call(callCtx, "setScrim", map[string]any{
		"topColor":    int64(topARGB),
		"bottomColor": int64(bottomARGB),
		"animate":     animate,
	}, nil)
	if errors.Is(err, errors.ErrUnsupported) {
		return nil
	}
	return err
}
