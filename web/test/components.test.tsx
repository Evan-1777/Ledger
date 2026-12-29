import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OverlayStackProvider, useOverlayStack } from '../src/components/OverlayStack';
import type { OverlayStackAPI } from '../src/components/OverlayStack';
import {
  Badge,
  Button,
  CapsuleTabs,
  ConfirmDialog,
  MobileHeaderSlotContext,
  OverflowMenu,
  PageHeader,
  SheetDialog,
} from '../src/components/primitives';
import { DonutChart, TrendChart } from '../src/components/Charts';
import { ToastViewport } from '../src/components/Toast';
import type { CategoryStat } from '../src/lib/api';

function NestedOverlayHarness({
  confirmLocked = false,
  onStackRef,
}: {
  confirmLocked?: boolean;
  onStackRef?: (api: ReturnType<typeof useOverlayStack>) => void;
}) {
  const stack = useOverlayStack();
  onStackRef?.(stack);

  const [sheetOpen, setSheetOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <div>
      <button type="button" onClick={() => setDrawerOpen(true)}>
        open-drawer
      </button>
      <button type="button" onClick={() => setConfirmOpen(true)}>
        open-confirm
      </button>

      <SheetDialog open={sheetOpen} onClose={() => setSheetOpen(false)} title="基础抽屉">
        <div>sheet-body</div>
      </SheetDialog>

      <SheetDialog
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="标签侧栏"
        variant="drawer"
      >
        <div>drawer-body</div>
      </SheetDialog>

      <ConfirmDialog
        open={confirmOpen}
        title="删除确认"
        description="确认删除此项"
        loading={confirmLocked}
        onConfirm={vi.fn()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

describe('OverlayStack & Sheet/ConfirmDialog', () => {
  test('dismisses nested ConfirmDialog -> Drawer -> Sheet in strict LIFO order via Escape', () => {
    const stackRef: { current: OverlayStackAPI | null } = { current: null };
    render(
      <OverlayStackProvider>
        <NestedOverlayHarness onStackRef={(api) => (stackRef.current = api)} />
      </OverlayStackProvider>
    );

    fireEvent.click(screen.getByText('open-drawer'));
    fireEvent.click(screen.getByText('open-confirm'));

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('drawer-body')).toBeInTheDocument();
    expect(screen.getByText('sheet-body')).toBeInTheDocument();
    expect(stackRef.current?.size()).toBe(3);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(stackRef.current?.size()).toBe(2);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('drawer-body')).not.toBeInTheDocument();
    expect(stackRef.current?.size()).toBe(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('sheet-body')).not.toBeInTheDocument();
    expect(stackRef.current?.hasOpenOverlay()).toBe(false);
  });

  test('blocks Escape and dismissTop when top overlay is locked', () => {
    const stackRef: { current: OverlayStackAPI | null } = { current: null };
    render(
      <OverlayStackProvider>
        <NestedOverlayHarness confirmLocked onStackRef={(api) => (stackRef.current = api)} />
      </OverlayStackProvider>
    );

    fireEvent.click(screen.getByText('open-confirm'));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(stackRef.current?.dismissTop()).toBe(true);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  test('SheetDialog traps Tab focus inside modal panel', () => {
    render(
      <OverlayStackProvider>
        <SheetDialog
          open
          onClose={vi.fn()}
          title="焦点陷阱测试"
          footer={<button type="button">确定按钮</button>}
        >
          <input aria-label="输入项" />
        </SheetDialog>
      </OverlayStackProvider>
    );
    const dialog = screen.getByRole('dialog', { name: '焦点陷阱测试' });
    const confirmBtn = screen.getByRole('button', { name: '确定按钮' });
    const closeBtn = screen.getByRole('button', { name: '关闭' });
    confirmBtn.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmBtn);
  });
});

describe('CapsuleTabs, Button, Badge, OverflowMenu & Toast', () => {
  test('CapsuleTabs switches active tab, supports arrow navigation, counts (incl. 0) and iconOnly', () => {
    const onChange = vi.fn();
    render(
      <CapsuleTabs
        value="expense"
        onChange={onChange}
        ariaLabel="类型"
        options={[
          { value: 'expense', label: '支出', count: 3 },
          { value: 'income', label: '收入', count: 0 },
        ]}
      />
    );
    const expenseTab = screen.getByRole('tab', { name: /支出/ });
    expect(expenseTab).toHaveAttribute('aria-selected', 'true');
    expect(expenseTab).toHaveTextContent('3');
    expect(screen.getByRole('tab', { name: /收入/ })).toHaveTextContent('0');
    fireEvent.keyDown(expenseTab, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('income');
    fireEvent.click(screen.getByRole('tab', { name: /收入/ }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  test('CapsuleTabs scrollable mode preserves tablist semantics, arrow navigation, and edge fade flags', () => {
    const onChange = vi.fn();
    const { container } = render(
      <CapsuleTabs
        value="client"
        onChange={onChange}
        ariaLabel="设置分区"
        scrollable
        fullWidth
        pageLevel
        options={[
          { value: 'client', label: '客户端' },
          { value: 'categories', label: '分类与标签' },
          { value: 'channels', label: '资产与负债' },
          { value: 'templates', label: '常用模板' },
          { value: 'connection', label: '汇率与偏好' },
        ]}
      />
    );

    const rail = container.querySelector('.capsule-rail-scroll');
    const scroller = container.querySelector('.capsule-scroll') as HTMLDivElement | null;
    const track = screen.getByRole('tablist', { name: '设置分区' });
    expect(rail).toBeInTheDocument();
    expect(scroller).toBeInTheDocument();
    expect(track).toHaveClass('capsule-track');

    if (scroller) {
      let currentScrollLeft = 0;
      Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 300 });
      Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 420 });
      Object.defineProperty(scroller, 'scrollLeft', {
        configurable: true,
        get: () => currentScrollLeft,
        set: (v: number) => {
          currentScrollLeft = v;
        },
      });

      fireEvent.scroll(scroller);
      expect(scroller).toHaveAttribute('data-fade-left', 'false');
      expect(scroller).toHaveAttribute('data-fade-right', 'true');

      currentScrollLeft = 60;
      fireEvent.scroll(scroller);
      expect(scroller).toHaveAttribute('data-fade-left', 'true');
      expect(scroller).toHaveAttribute('data-fade-right', 'true');

      currentScrollLeft = 120;
      fireEvent.scroll(scroller);
      expect(scroller).toHaveAttribute('data-fade-left', 'true');
      expect(scroller).toHaveAttribute('data-fade-right', 'false');
    }

    const clientTab = screen.getByRole('tab', { name: '客户端' });
    fireEvent.keyDown(clientTab, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('categories');
  });

  test('Button renders distinct v2.0.0 solid/danger variants and 28px toolbar size', () => {
    render(
      <div>
        <Button variant="primary">主操作</Button>
        <Button variant="danger">删除项</Button>
        <Button variant="secondary" size="sm">筛选</Button>
      </div>
    );
    expect(screen.getByRole('button', { name: '主操作' })).toHaveAttribute('data-variant', 'solid');
    const dangerBtn = screen.getByRole('button', { name: '删除项' });
    expect(dangerBtn).toHaveAttribute('data-variant', 'danger');
    expect(dangerBtn.className).not.toContain('opacity-90');
    expect(screen.getByRole('button', { name: '筛选' })).toHaveAttribute('data-size', 'sm');
  });

  test('Button and Badge render without wrap regressions', () => {
    render(
      <div>
        <Button variant="primary" loading>
          保存中
        </Button>
        <Badge tone="warning">已退 ¥12.00</Badge>
      </div>
    );
    expect(screen.getByRole('button', { name: '保存中' })).toBeDisabled();
    expect(screen.getByText('已退 ¥12.00')).toBeInTheDocument();
  });

  test('OverflowMenu opens via trigger and invokes selected action', () => {
    const onEdit = vi.fn();
    render(
      <OverlayStackProvider>
        <OverflowMenu
          label="操作菜单"
          items={[
            { label: '编辑', onSelect: onEdit },
            { label: '删除', danger: true, onSelect: vi.fn() },
          ]}
        />
      </OverlayStackProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: '操作菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    const trigger = screen.getByRole('button', { name: '操作菜单' });
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  test('ToastViewport renders messages and dismisses on button click', () => {
    const onDismiss = vi.fn();
    render(
      <ToastViewport
        toasts={[{ id: 't1', type: 'success', message: '账单已保存' }]}
        onDismiss={onDismiss}
      />
    );
    expect(screen.getByText('账单已保存')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭通知' }));
    expect(onDismiss).toHaveBeenCalledWith('t1');
  });

  test('CapsuleTabs stays stable across re-renders with inline options arrays', () => {
    function InlineOptionsHarness() {
      const [tab, setTab] = useState<'a' | 'b'>('a');
      return (
        <CapsuleTabs
          value={tab}
          onChange={setTab}
          ariaLabel="内联切换"
          options={[
            { value: 'a', label: '支出' },
            { value: 'b', label: '收入' },
          ]}
        />
      );
    }
    render(<InlineOptionsHarness />);
    fireEvent.click(screen.getByRole('tab', { name: '收入' }));
    expect(screen.getByRole('tab', { name: '收入' })).toHaveAttribute('aria-selected', 'true');
  });

  test('PageHeader renders mobileAction into Portal host without re-render loops', () => {
    function MobileHeaderHarness() {
      const [title, setTitle] = useState('');
      const [host, setHost] = useState<HTMLDivElement | null>(null);
      const [count, setCount] = useState(0);
      return (
        <MobileHeaderSlotContext.Provider value={{ isMobile: true, setTitle, actionHost: host }}>
          <div>
            <h1>{title}</h1>
            <div ref={setHost} data-testid="action-host" />
            <PageHeader
              title="账目流水"
              mobileAction={
                <button type="button" onClick={() => setCount((c) => c + 1)}>
                  批量({count})
                </button>
              }
            />
          </div>
        </MobileHeaderSlotContext.Provider>
      );
    }
    render(<MobileHeaderHarness />);
    expect(screen.getByRole('heading', { name: '账目流水' })).toBeInTheDocument();
    const actionBtn = screen.getByRole('button', { name: '批量(0)' });
    expect(screen.getByTestId('action-host')).toContainElement(actionBtn);
    fireEvent.click(actionBtn);
    expect(screen.getByRole('button', { name: '批量(1)' })).toBeInTheDocument();
  });
});

describe('Charts (Recharts DonutChart & TrendChart)', () => {
  const sampleItems: CategoryStat[] = [
    {
      id: 1,
      name: '餐饮',
      amount: 600,
      percentage: 60,
      tags: [
        { id: 11, name: '午餐', amount: 400, percentage: 66.7 },
        { id: 12, name: '咖啡', amount: 200, percentage: 33.3 },
      ],
    },
    {
      id: 2,
      name: '交通',
      amount: 400,
      percentage: 40,
      tags: [{ id: 21, name: '地铁', amount: 400, percentage: 100 }],
    },
  ];

  test('DonutChart shows empty copy when no data and supports tag drill-down', () => {
    const { rerender } = render(<DonutChart data={[]} total={0} mode="expense" />);
    expect(screen.getByText(/暂无支出构成/)).toBeInTheDocument();

    const onSelect = vi.fn();
    rerender(<DonutChart data={sampleItems} total={1000} mode="expense" onSelectCategory={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /餐饮/ }));
    expect(screen.getByText('餐饮 · 细分标签')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '午餐' }));
    expect(onSelect).toHaveBeenCalledWith(1, 11);
  });

  test('TrendChart handles empty and non-empty monthly trends', () => {
    const { rerender } = render(<TrendChart data={[]} />);
    expect(screen.getByText('暂无趋势数据')).toBeInTheDocument();

    rerender(
      <TrendChart
        data={[
          { month: '2026-11', expense: 1200, income: 5000 },
          { month: '2026-12', expense: 1500, income: 5200 },
        ]}
      />
    );
    expect(screen.getByText('支出')).toBeInTheDocument();
    expect(screen.getByText('收入')).toBeInTheDocument();
  });
});
