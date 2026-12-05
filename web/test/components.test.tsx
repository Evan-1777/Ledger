import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OverlayStackProvider, useOverlayStack } from '../src/components/OverlayStack';
import type { OverlayStackAPI } from '../src/components/OverlayStack';
import { ConfirmDialog, SheetDialog } from '../src/components/primitives';
import { DonutChart } from '../src/components/Charts';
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
