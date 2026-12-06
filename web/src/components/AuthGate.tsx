import { useEffect, useMemo, useState } from 'react';
import type { FC, FormEvent, ReactNode } from 'react';
import { useSession } from '../state/SessionContext';
import { isNativePlatform } from '../native/platform';
import { validateServerUrlPolicy } from '../native/serverUrl';
import { Badge, Button, GroupedCard, IconButton } from './primitives';
import { BrandIcon, EyeIcon, EyeOffIcon, LockIcon, ServerIcon } from './Icons';

export interface AuthGateProps {
  children: ReactNode;
}

export const AuthGate: FC<AuthGateProps> = ({ children }) => {
  const { phase, serverUrl, busy, loginError, clearLoginError, login } = useSession();
  const native = isNativePlatform();

  const [urlInput, setUrlInput] = useState(serverUrl ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (serverUrl !== null) {
      setUrlInput(serverUrl);
    }
  }, [serverUrl]);

  useEffect(() => {
    if (phase === 'locked') {
      setPassword('');
    }
  }, [phase]);

  const localHttpPreview = useMemo(() => {
    if (!native || !urlInput.trim()) return false;
    try {
      return validateServerUrlPolicy(urlInput).isInsecureLocalHttp;
    } catch {
      return false;
    }
  }, [native, urlInput]);

  if (phase === 'booting') {
    return (
      <div
        role="status"
        aria-label="正在加载"
        className="min-h-dvh flex items-center justify-center bg-[var(--bg-canvas)]"
      >
        <div className="w-7 h-7 rounded-full border-2 border-[var(--separator)] border-t-[var(--accent)] animate-spin" />
      </div>
    );
  }

  if (phase === 'authenticated') {
    return <>{children}</>;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    await login(password, native ? urlInput : undefined);
  };

  return (
    <div className="min-h-dvh flex items-center justify-center px-5 py-10 bg-[var(--bg-canvas)]">
      <GroupedCard variant="hero" className="w-full max-w-[380px] p-6 sm:p-7 animate-scale-in">
        <div className="flex flex-col items-center text-center mb-6">
          <BrandIcon size={44} className="mb-3" />
          <h1 className="m-0 text-[22px] font-bold tracking-[-0.02em] text-[var(--label-primary)]">
            Ledger
          </h1>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          {native && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="auth-server-url"
                  className="text-[13px] font-medium text-[var(--label-secondary)] inline-flex items-center gap-1.5"
                >
                  <ServerIcon size={14} />
                  服务器地址
                </label>
                {localHttpPreview && <Badge tone="neutral">局域网明文连接</Badge>}
              </div>
              <input
                id="auth-server-url"
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="https://ledger.example.com"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (loginError) clearLoginError();
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface-secondary)] border border-[var(--separator)] text-[15px] text-[var(--label-primary)] placeholder:text-[var(--label-tertiary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="auth-password"
              className="text-[13px] font-medium text-[var(--label-secondary)] inline-flex items-center gap-1.5"
            >
              <LockIcon size={14} />
              管理员密码
            </label>
            <div className="relative flex items-center">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="输入密码"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (loginError) clearLoginError();
                }}
                className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl bg-[var(--bg-surface-secondary)] border border-[var(--separator)] text-[15px] text-[var(--label-primary)] placeholder:text-[var(--label-tertiary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
              />
              <div className="absolute right-1">
                <IconButton
                  label={showPassword ? '隐藏密码' : '显示密码'}
                  size={34}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
                </IconButton>
              </div>
            </div>
          </div>

          {loginError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-[var(--tone-expense-soft)] text-[var(--tone-expense)] text-[13px] font-medium"
            >
              {loginError}
            </div>
          )}

          <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full mt-1">
            {native ? '连接并解锁' : '解锁'}
          </Button>
        </form>
      </GroupedCard>
    </div>
  );
};
