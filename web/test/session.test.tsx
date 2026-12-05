import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SessionProvider, useSession } from '../src/state/SessionContext';
import { AuthGate } from '../src/components/AuthGate';
import { ApiError, api } from '../src/lib/api';
import { CACHE_KEYS, writeSnapshot } from '../src/lib/cache';
import { isNativePlatform } from '../src/native/platform';
import { resetHttpRuntimeCache } from '../src/native/http';
import { lifecycle } from '../src/native/lifecycle';

vi.mock('../src/native/platform', () => ({
  isNativePlatform: vi.fn(() => false),
}));

let resumeHandler: (() => void) | null = null;

function SnapshotConsumer() {
  const { initialSnapshots, phase } = useSession();
  if (!initialSnapshots?.transactions) {
    return <div>skeleton-flash</div>;
  }
  return (
    <div>
      <span>phase:{phase}</span>
      <span>tx:{initialSnapshots.transactions[0]?.description}</span>
    </div>
  );
}

describe('SessionContext & AuthGate', () => {
  beforeEach(() => {
    vi.mocked(isNativePlatform).mockReturnValue(false);
    resetHttpRuntimeCache();
    localStorage.clear();
    resumeHandler = null;
    vi.spyOn(lifecycle, 'onForegroundResume').mockImplementation((cb) => {
      resumeHandler = cb;
      return () => {
        resumeHandler = null;
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('offline cold start with token hydrates snapshots during booting with zero skeleton flash', async () => {
    localStorage.setItem('ledger_token', 'tok-offline');
    await writeSnapshot(CACHE_KEYS.transactions, 'same-origin', [
      { id: 1, description: '早高峰咖啡', amount: 18 },
    ]);

    vi.spyOn(api, 'checkAuth').mockRejectedValue(
      new ApiError({ status: 0, isNetworkError: true, message: 'offline' })
    );

    let sawSkeletonAfterAuth = false;
    function Observer() {
      const { phase, initialSnapshots } = useSession();
      if (phase === 'authenticated' && !initialSnapshots?.transactions) {
        sawSkeletonAfterAuth = true;
      }
      return <SnapshotConsumer />;
    }

    render(
      <SessionProvider>
        <AuthGate>
          <Observer />
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('tx:早高峰咖啡')).toBeInTheDocument();
    });
    expect(sawSkeletonAfterAuth).toBe(false);
    expect(screen.getByText('phase:authenticated')).toBeInTheDocument();
  });

  test('background checkAuth 401 clears token and locks session', async () => {
    localStorage.setItem('ledger_token', 'tok-expired');
    await writeSnapshot(CACHE_KEYS.transactions, 'same-origin', [{ id: 1, description: '旧流水' }]);

    vi.spyOn(api, 'checkAuth').mockRejectedValue(
      new ApiError({ status: 401, isUnauthorized: true, message: 'expired' })
    );

    render(
      <SessionProvider>
        <AuthGate>
          <div>main-app</div>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('管理员密码')).toBeInTheDocument();
    });
    expect(localStorage.getItem('ledger_token')).toBeNull();
    expect(screen.queryByText('main-app')).not.toBeInTheDocument();
  });

  test('foreground resume preserves session on network error and locks on 401', async () => {
    localStorage.setItem('ledger_token', 'tok-live');
    const checkSpy = vi
      .spyOn(api, 'checkAuth')
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new ApiError({ status: 0, isNetworkError: true, message: 'offline' }))
      .mockRejectedValueOnce(new ApiError({ status: 401, isUnauthorized: true, message: '401' }));

    render(
      <SessionProvider>
        <AuthGate>
          <div>main-app</div>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => expect(screen.getByText('main-app')).toBeInTheDocument());

    // 1st resume: offline -> stays authenticated
    await act(async () => {
      resumeHandler?.();
    });
    expect(screen.getByText('main-app')).toBeInTheDocument();

    // 2nd resume: 401 -> locks & clears token
    await act(async () => {
      resumeHandler?.();
    });
    await waitFor(() => expect(screen.getByLabelText('管理员密码')).toBeInTheDocument());
    expect(localStorage.getItem('ledger_token')).toBeNull();
    expect(checkSpy).toHaveBeenCalledTimes(3);
  });

  test('Web mode hides server URL input; Native mode rejects public HTTP and allows LAN HTTP', async () => {
    // Web mode
    vi.mocked(isNativePlatform).mockReturnValue(false);
    const { unmount } = render(
      <SessionProvider>
        <AuthGate>
          <div>web-main</div>
        </AuthGate>
      </SessionProvider>
    );
    await waitFor(() => expect(screen.getByLabelText('管理员密码')).toBeInTheDocument());
    expect(screen.queryByLabelText('服务器地址')).not.toBeInTheDocument();
    unmount();

    // Native mode
    vi.mocked(isNativePlatform).mockReturnValue(true);
    const loginSpy = vi.spyOn(api, 'login').mockResolvedValue({ token: 'tok-lan', expires_at: 999999 });

    render(
      <SessionProvider>
        <AuthGate>
          <div>native-main</div>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => expect(screen.getByLabelText('服务器地址')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('服务器地址'), {
      target: { value: 'http://ledger.example.com' },
    });
    fireEvent.change(screen.getByLabelText('管理员密码'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: '连接并解锁' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/HTTPS/));
    expect(loginSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('服务器地址'), {
      target: { value: 'http://192.168.1.10:8080' },
    });
    expect(screen.getByText('局域网明文连接')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '连接并解锁' }));
    await waitFor(() => expect(screen.getByText('native-main')).toBeInTheDocument());
    expect(loginSpy).toHaveBeenCalledWith('secret', 'http://192.168.1.10:8080');
  });

  test('wrong password 401 shows inline error without triggering session-expired loop', async () => {
    vi.spyOn(api, 'login').mockRejectedValue(
      new ApiError({ status: 401, isUnauthorized: true, message: '密码错误' })
    );

    render(
      <SessionProvider>
        <AuthGate>
          <div>main-app</div>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => expect(screen.getByLabelText('管理员密码')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('管理员密码'), { target: { value: 'bad-pass' } });
    fireEvent.click(screen.getByRole('button', { name: '解锁' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('密码错误'));
    expect(screen.getByRole('alert')).not.toHaveTextContent('登录已过期');
  });
});
