import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, SegmentedControl, TooltipProvider } from '../src/ui';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import {
  BrandMark,
  CategoryAvatar,
  CircularProgressRing,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FittedSheet,
  MobileHeader,
  OverflowMenu,
  ProgressBar,
  SwitchRow,
} from '../src/components/primitives';
import { MonthlyTrendChart, NetWorthTrendChart } from '../src/components/Charts';
import { ToastContainer } from '../src/components/Toast';

describe('Mobile UI primitives & charts', () => {
  it('renders ConfirmDialog as alertdialog and wires confirm/cancel actions', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <OverlayStackProvider>
        <ConfirmDialog
          open
          title="删除账单"
          description="永久删除该账单？"
          confirmLabel="确认删除"
          danger
          onConfirm={onConfirm}
          onClose={onClose}
        />
      </OverlayStackProvider>
    );

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('永久删除该账单？')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '确认删除' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders FittedSheet with title and content, and SwitchRow toggles accessible state', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();

    render(
      <OverlayStackProvider>
        <FittedSheet open onClose={vi.fn()} title="筛选条件">
          <SwitchRow
            label="不计入统计"
            description="隐藏特殊账单"
            checked={false}
            onCheckedChange={onToggle}
          />
        </FittedSheet>
      </OverlayStackProvider>
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const sw = screen.getByRole('switch', { name: /不计入统计/ });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await user.click(sw);
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it('renders OverflowMenu items and invokes onSelect cleanly', async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    const onDelete = vi.fn();

    render(
      <TooltipProvider>
        <OverflowMenu
          trigger={
            <Button variant="ghost" size="sm">
              更多
            </Button>
          }
          groups={[
            {
              items: [
                { id: 'rename', label: '重命名', onSelect: onRename },
                { id: 'delete', label: '删除', tone: 'danger', onSelect: onDelete },
              ],
            },
          ]}
        />
      </TooltipProvider>
    );

    await user.click(screen.getByRole('button', { name: '更多' }));
    await user.click(screen.getByRole('menuitem', { name: '删除' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('renders charts, progress bars, category icons, headers, states, and toasts', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onDismiss = vi.fn();

    render(
      <div>
        <MobileHeader title="账目流水" scrolled />
        <BrandMark size={28} />
        <CategoryAvatar name="餐饮美食" type="expense" />
        <CategoryAvatar name="工资" type="income" />
        <ProgressBar percent={65} tone="warning" />
        <CircularProgressRing percent={80} ariaLabel="预算进度" />
        <SegmentedControl
          ariaLabel="视图"
          options={[
            { id: 'a', label: '支出' },
            { id: 'b', label: '收入' },
          ]}
          value="a"
          onValueChange={vi.fn()}
        />
        <MonthlyTrendChart
          mode="expense"
          data={[
            { month: '2026-11', expense: 1200, income: 8000 },
            { month: '2026-12', expense: 980, income: 8500 },
          ]}
        />
        <NetWorthTrendChart
          data={[
            { month: '2026-11', total_assets: 10000, total_liabilities: 1000, net_assets: 9000 },
            { month: '2026-12', total_assets: 12000, total_liabilities: 500, net_assets: 11500 },
          ]}
        />
        <EmptyState title="暂无记录" />
        <ErrorState message="网络异常" onRetry={onRetry} />
        <ToastContainer
          toasts={[{ id: 't1', type: 'success', message: '已保存' }]}
          onDismiss={onDismiss}
        />
      </div>
    );

    expect(screen.getByRole('heading', { name: '账目流水' })).toBeInTheDocument();
    expect(screen.getByText('已保存')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(onDismiss).toHaveBeenCalledWith('t1');
  });
});
