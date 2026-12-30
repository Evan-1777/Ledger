import { useId, useState } from 'react';
import type { FC, FormEvent, ReactNode } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { Button } from '../ui';
import { useSession } from '../state/SessionContext';
import { BrandMark } from './primitives';

export const AuthGate: FC<{ children: ReactNode }> = ({ children }) => {
  const { phase, busy, loginError, clearLoginError, login } = useSession();
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const passwordId = useId();
  const errorId = useId();

  if (phase === 'authenticated') {
    return <>{children}</>;
  }

  if (phase === 'booting') {
    return (
      <div className="mobile-stage">
        <div className="mobile-frame items-center justify-center gap-3">
          <BrandMark size={36} />
          <Loader2
            size={18}
            strokeWidth={1.75}
            className="animate-spin text-[var(--ui-text-muted)]"
            aria-label="正在加载"
          />
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const ok = await login(password);
    if (ok) {
      setPassword('');
    }
  };

  return (
    <div className="mobile-stage">
      <div className="mobile-frame">
        <div className="mobile-scroll-viewport flex flex-col justify-center px-6 py-10">
          <div className="mx-auto w-full max-w-[320px]">
            <div className="flex flex-col items-start gap-3 pb-7">
              <BrandMark size={38} />
              <h1 className="m-0 font-[var(--ui-font-display)] text-[24px] font-medium leading-8 tracking-tight text-[var(--ui-text-primary)]">
                Ledger
              </h1>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={passwordId}
                  className="text-[12px] font-medium text-[var(--ui-text-secondary)]"
                >
                  管理员密码
                </label>
                <div className="relative">
                  <input
                    id={passwordId}
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoFocus
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (loginError) clearLoginError();
                    }}
                    aria-invalid={Boolean(loginError)}
                    aria-describedby={loginError ? errorId : undefined}
                    placeholder="输入密码解锁账本"
                    className="mobile-input pr-11"
                  />
                  <button
                    type="button"
                    aria-label={showPwd ? '隐藏密码' : '显示密码'}
                    onClick={() => setShowPwd((v) => !v)}
                    className="touch-target absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ui-text-muted)]"
                  >
                    {showPwd ? (
                      <EyeOff size={16} strokeWidth={1.65} aria-hidden="true" />
                    ) : (
                      <Eye size={16} strokeWidth={1.65} aria-hidden="true" />
                    )}
                  </button>
                </div>
                {loginError && (
                  <p
                    id={errorId}
                    role="alert"
                    className="m-0 pt-0.5 text-[12px] leading-4 text-[var(--ui-status-danger-fg)]"
                  >
                    {loginError}
                  </p>
                )}
              </div>

              <Button
                type="submit"
                variant="solid"
                size="md"
                loading={busy}
                className="mt-1 w-full !h-[42px]"
              >
                解锁
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
