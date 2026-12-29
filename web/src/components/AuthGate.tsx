import { useEffect, useId, useRef, useState } from 'react';
import type { FC, FormEvent, ReactNode } from 'react';
import { isNativePlatform } from '../native/platform';
import { validateServerUrlPolicy } from '../native/serverUrl';
import { useSession } from '../state/SessionContext';
import { EyeIcon, EyeOffIcon, ServerIcon } from './Icons';
import { BrandMark, Button } from './primitives';

export const AuthGate: FC<{ children: ReactNode }> = ({ children }) => {
  const { phase, serverUrl, busy, loginError, clearLoginError, login } = useSession();
  const native = isNativePlatform();

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rawServerUrl, setRawServerUrl] = useState(serverUrl ?? '');
  const [localError, setLocalError] = useState<string | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const passwordId = useId();
  const serverId = useId();
  const errorId = useId();
  const prevPhaseRef = useRef(phase);

  useEffect(() => {
    if (serverUrl) setRawServerUrl(serverUrl);
  }, [serverUrl]);

  useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    prevPhaseRef.current = phase;
    if (phase !== 'locked') return;
    if (prevPhase === 'authenticated') {
      setPassword('');
      setLocalError(null);
    }
    if (!native) {
      const timer = setTimeout(() => {
        if (!passwordInputRef.current?.value) {
          passwordInputRef.current?.focus({ preventScroll: true });
        }
      }, 40);
      return () => clearTimeout(timer);
    }
  }, [phase, native]);

  if (phase === 'booting') {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--ui-surface-canvas)]">
        <div
          role="status"
          aria-label="加载中"
          className="h-6 w-6 animate-spin rounded-full border-2 border-[var(--ui-border-default)] border-t-[var(--ui-accent-solid)]"
        />
      </div>
    );
  }

  if (phase === 'authenticated') {
    return <>{children}</>;
  }

  let lanWarning = false;
  if (native && rawServerUrl.trim()) {
    try {
      lanWarning = validateServerUrlPolicy(rawServerUrl).isInsecureLocalHttp;
    } catch {
      lanWarning = false;
    }
  }

  const displayError = localError ?? loginError;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearLoginError();

    if (native) {
      try {
        validateServerUrlPolicy(rawServerUrl);
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : '请输入有效的服务器地址');
        return;
      }
    }
    if (!password.trim()) {
      setLocalError('请输入管理员密码');
      passwordInputRef.current?.focus();
      return;
    }

    await login(password, native ? rawServerUrl : undefined);
  };

  return (
    <main className="flex h-full min-h-0 flex-col items-center overflow-y-auto bg-[var(--ui-surface-shell)] px-4 py-12 min-[840px]:min-h-[100dvh] min-[840px]:justify-center">
      <div className="mono-card my-auto w-full max-w-[360px] p-6 min-[600px]:p-7">
        <div className="mb-6 flex items-center gap-2.5">
          <BrandMark size={28} />
          <div className="min-w-0">
            <h1 className="text-[18px] font-medium leading-tight tracking-[-0.015em] text-[var(--ui-text-primary)]">
              Ledger
            </h1>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4" noValidate>
          {native ? (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={serverId}
                className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--ui-text-secondary)]"
              >
                <ServerIcon size={13} />
                服务器地址
              </label>
              <input
                id={serverId}
                type="url"
                inputMode="url"
                autoComplete="url"
                placeholder="https://ledger.example.com"
                value={rawServerUrl}
                onChange={(e) => {
                  setRawServerUrl(e.target.value);
                  setLocalError(null);
                  clearLoginError();
                }}
                disabled={busy}
                className="mono-input"
              />
              {lanWarning ? (
                <p className="text-[12px] text-[var(--ui-status-warning-fg)]">局域网明文连接</p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={passwordId}
              className="text-[12px] font-medium text-[var(--ui-text-secondary)]"
            >
              管理员密码
            </label>
            <div className="relative">
              <input
                ref={passwordInputRef}
                id={passwordId}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="输入密码"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setLocalError(null);
                  clearLoginError();
                }}
                disabled={busy}
                aria-invalid={Boolean(displayError)}
                aria-describedby={displayError ? errorId : undefined}
                className="mono-input pr-10"
              />
              <button
                type="button"
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="touch-target absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)] cursor-pointer"
              >
                {showPassword ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
              </button>
            </div>
          </div>

          {displayError ? (
            <p
              id={errorId}
              role="alert"
              className="rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-status-danger-bg)] px-3 py-2 text-[12px] text-[var(--ui-status-danger-fg)]"
            >
              {displayError}
            </p>
          ) : null}

          <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-1 w-full">
            {native ? '连接并解锁' : '解锁'}
          </Button>
        </form>
      </div>
    </main>
  );
};
