import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OverlayStackProvider, useOverlayStack } from '../src/components/OverlayStack';
import type { OverlayStackAPI } from '../src/components/OverlayStack';
import { Badge, Button, ConfirmDialog, OverflowMenu, SheetDialog } from '../src/components/primitives';
import { DonutChart } from '../src/components/Charts';
import { Toast } from '../src/components/Toast';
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

    // 1st Esc: closes ConfirmDialog only
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByText('drawer-body')).toBeInTheDocument();
    expect(screen.getByText('sheet-body')).toBeInTheDocument();
    expect(stackRef.current?.size()).toBe(2);

    // 2nd Esc: closes Drawer only
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('drawer-body')).not.toBeInTheDocument();
    expect(screen.getByText('sheet-body')).toBeInTheDocument();
    expect(stackRef.current?.size()).toBe(1);

    // 3rd Esc: closes Sheet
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

    // dismissTop still returns true (handled/blocked) so back button does not leak underneath
    expect(stackRef.current?.dismissTop()).toBe(true);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('sheet-body')).toBeInTheDocument();
  });

  test.each(['pointercancel', 'background', 'blur'])('resets a sheet drag on %s without closing it', (interruption) => {
    const close = vi.fn();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    render(<SheetDialog open title="中断手势" onClose={close}><input aria-label="金额" defaultValue="128" /></SheetDialog>);
    const panel = screen.getByRole('dialog', { name: '中断手势' });
    const grabber = panel.firstElementChild!;
    fireEvent.pointerDown(grabber, { pointerId: 8, button: 0, clientY: 100 });
    fireEvent.pointerMove(grabber, { pointerId: 8, clientY: 210 });
    expect(panel.style.transform).toBe('translateY(110px)');
    if (interruption === 'pointercancel') fireEvent.pointerCancel(grabber, { pointerId: 8 });
    else if (interruption === 'blur') fireEvent.blur(window);
    else {
      hidden.mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
    }
    fireEvent.pointerUp(grabber, { pointerId: 8, clientY: 210 });
    expect(panel.style.transform).toBe('');
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText('金额')).toHaveValue('128');
    expect(document.body.style.overflow).toBe('hidden');
    hidden.mockRestore();
  });

  test('auto-unregisters overlay when component unmounts', () => {
    const stackRef: { current: OverlayStackAPI | null } = { current: null };
    function UnmountHarness({ show }: { show: boolean }) {
      stackRef.current = useOverlayStack();
      return show ? (
        <SheetDialog open onClose={vi.fn()} title="临时弹层">
          <div>temp</div>
        </SheetDialog>
      ) : null;
    }

    const { rerender } = render(
      <OverlayStackProvider>
        <UnmountHarness show />
      </OverlayStackProvider>
    );
    expect(stackRef.current?.hasOpenOverlay()).toBe(true);

    rerender(
      <OverlayStackProvider>
        <UnmountHarness show={false} />
      </OverlayStackProvider>
    );
    expect(stackRef.current?.hasOpenOverlay()).toBe(false);
  });
});

describe('DonutChart', () => {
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

  test('renders empty state cleanly with no NaN SVG attributes', () => {
    const { container } = render(<DonutChart items={[]} emptyLabel="本期无支出" />);
    expect(screen.getByText('本期无支出')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('NaN');
  });

  test('renders single 100% item and long amount with valid SVG attributes', () => {
    const single: CategoryStat[] = [
      { id: 9, name: '房租', amount: 12345678.9, percentage: 100, tags: [] },
    ];
    const { container } = render(<DonutChart items={single} perspective="expense" />);
    expect(screen.getAllByText('12,345,678.90').length).toBeGreaterThanOrEqual(1);
    expect(container.innerHTML).not.toContain('NaN');
  });

  test('drills down into category tags on click, supports return and view-stream callback', () => {
    const onViewStream = vi.fn();
    render(<DonutChart items={sampleItems} onViewStream={onViewStream} />);

    fireEvent.click(screen.getByRole('button', { name: /餐饮/ }));
    expect(screen.getByText('餐饮 · 细分标签')).toBeInTheDocument();
    expect(screen.getByText('午餐')).toBeInTheDocument();
    expect(screen.getByText('咖啡')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看流水' }));
    expect(onViewStream).toHaveBeenCalledTimes(1);
    expect(onViewStream).toHaveBeenCalledWith(sampleItems[0]);

    fireEvent.click(screen.getByRole('button', { name: '返回全部' }));
    expect(screen.queryByText('餐饮 · 细分标签')).not.toBeInTheDocument();
  });
});

describe('UI primitives contracts (SheetDialog, Button, Badge, OverflowMenu)', () => {
  test('SheetDialog applies --kb-inset on outer wrapper rather than panel paddingBottom', () => {
    render(
      <OverlayStackProvider>
        <SheetDialog open onClose={vi.fn()} title="记一笔">
          <div>sheet-content</div>
        </SheetDialog>
      </OverlayStackProvider>
    );

    const dialog = screen.getByRole('dialog', { name: '记一笔' });
    expect(dialog.style.paddingBottom).toBe('');
    expect(dialog.parentElement?.style.bottom).toBe('var(--kb-inset)');
    expect(dialog.parentElement?.style.top).toBe('var(--kb-top, 0px)');
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');
  });

  test('SheetDialog scrolls internal body rather than document/scrollIntoView on input focus', () => {
    vi.useFakeTimers();
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    try {
      render(
        <OverlayStackProvider>
          <SheetDialog open onClose={vi.fn()} title="记一笔">
            <input aria-label="用途说明" />
          </SheetDialog>
        </OverlayStackProvider>
      );

      // Let initial mount rAF focusFirstElement settle before focusing input
      vi.advanceTimersByTime(20);

      const dialog = screen.getByRole('dialog', { name: '记一笔' });
      const bodyEl = dialog.querySelector('.overflow-y-auto') as HTMLElement;
      const scrollBySpy = vi.fn();
      bodyEl.scrollBy = scrollBySpy;
      vi.spyOn(bodyEl, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 400,
        left: 0,
        right: 390,
        width: 390,
        height: 300,
        x: 0,
        y: 100,
        toJSON: () => {},
      });

      const input = screen.getByLabelText('用途说明');
      vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({
        top: 420,
        bottom: 460,
        left: 0,
        right: 390,
        width: 390,
        height: 40,
        x: 0,
        y: 420,
        toJSON: () => {},
      });

      input.focus();
      vi.advanceTimersByTime(150);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(scrollBySpy).toHaveBeenCalledWith({ top: 72, behavior: 'smooth' });
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView;
      vi.useRealTimers();
    }
  });

  test('Button prevents line wrapping and renders spinner when loading', () => {
    const { rerender } = render(<Button>重置</Button>);
    const btn = screen.getByRole('button', { name: '重置' });
    expect(btn.className).toContain('whitespace-nowrap');
    expect(btn.className).toContain('flex-shrink-0');

    rerender(<Button loading>提交中</Button>);
    const loadingBtn = screen.getByRole('button', { name: '提交中' });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute('aria-busy', 'true');
    expect(loadingBtn.querySelector('.animate-spin')).not.toBeNull();
  });

  test('Badge enforces nowrap & non-shrinking and OverflowMenu forwards size', () => {
    const onOpenChange = vi.fn();
    render(
      <div>
        <Badge tone="neutral">已退款</Badge>
        <OverflowMenu
          label="更多操作"
          size={36}
          open={false}
          onOpenChange={onOpenChange}
          items={[{ label: '编辑', onSelect: vi.fn() }]}
        />
      </div>
    );

    const badge = screen.getByText('已退款');
    expect(badge.className).toContain('whitespace-nowrap');
    expect(badge.className).toContain('flex-shrink-0');

    const trigger = screen.getByRole('button', { name: '更多操作' });
    expect(trigger).toHaveStyle({ width: '36px', height: '36px' });
  });

  test('shell layering, no-blur scrim, accent button and bottom Toast anchor', () => {
    const { unmount } = render(
      <OverlayStackProvider>
        <SheetDialog open onClose={vi.fn()} title="记一笔">
          <div>sheet-content</div>
        </SheetDialog>
      </OverlayStackProvider>
    );
    const sheetWrapper = document.querySelector('.z-\\[60\\]');
    expect(sheetWrapper).not.toBeNull();
    const scrim = sheetWrapper?.querySelector('[aria-hidden="true"]');
    expect(scrim?.className ?? '').not.toContain('backdrop-blur');
    expect(screen.getByRole('dialog').className).toContain('z-[61]');
    unmount();

    const confirm = render(
      <OverlayStackProvider>
        <ConfirmDialog open title="确认" onConfirm={vi.fn()} onCancel={vi.fn()} />
      </OverlayStackProvider>
    );
    expect(document.querySelector('.z-\\[70\\]')).not.toBeNull();
    expect(screen.getByRole('alertdialog').className).toContain('z-[71]');
    confirm.unmount();

    const toast = render(
      <Toast
        toasts={[{ id: 't1', type: 'info', message: '已保存' }]}
        onDismiss={vi.fn()}
      />
    );
    const toastHost = document.querySelector('.z-\\[80\\]');
    expect(toastHost).not.toBeNull();
    expect(toastHost?.className).toContain('bottom-[calc(144px+var(--safe-bottom))]');
    expect(document.querySelector('[role="status"]')?.className ?? '').not.toContain('backdrop');
    toast.unmount();

    render(<Button variant="accent">保存</Button>);
    const accentBtn = screen.getByRole('button', { name: '保存' });
    expect(accentBtn.className).toContain('bg-[var(--accent)]');
  });
});
