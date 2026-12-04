import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, ShieldCheck, Unlock, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../api/client';
import type { AccessStatus } from '../types/trustchain';

interface OperatorAccessModalProps {
  open: boolean;
  reason?: string | null;
  accessStatus: AccessStatus | null;
  onClose: () => void;
  onChanged: () => void;
}

export const OperatorAccessModal: React.FC<OperatorAccessModalProps> = ({
  open,
  reason,
  accessStatus,
  onClose,
  onChanged,
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPassphrase('');
      setConfirmPass('');
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const isSetup = Boolean(accessStatus?.setup_required);
  const isUnlocked = Boolean(accessStatus?.unlocked);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isSetup && passphrase.trim().length < 8) {
      setError('Passphrase must be at least 8 characters long.');
      return;
    }
    if (isSetup && passphrase !== confirmPass) {
      setError('Passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      if (isSetup) {
        await api.setupOperator(passphrase);
      } else {
        await api.unlockOperator(passphrase);
      }
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleLock = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.lockOperator();
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to lock session');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.98 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="operator-modal-title"
          className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {isUnlocked ? (
                <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <KeyRound className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
              )}
              <div>
                <h2 id="operator-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {isUnlocked
                    ? 'Operator Access Active'
                    : isSetup
                      ? 'Set Operator Passphrase'
                      : 'Unlock Operator Access'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Public trace inspection, counterfactuals, simulation, and showcase playback never require authentication.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close operator dialog"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {reason && !isUnlocked && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
              {reason}
            </div>
          )}

          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
            <div className="font-medium text-slate-800 dark:text-slate-200">Protected Operator Endpoints:</div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              POST /api/decide · /outcome · /config · /reset · /state/import · /selftest
            </div>
          </div>

          {isUnlocked ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Your signed session bearer token is stored strictly in memory for this browser tab and automatically clears on reload or lock.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Keep Active
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleLock}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 cursor-pointer disabled:opacity-50"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{busy ? 'Locking...' : 'Lock Operator Mode'}</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-3">
                <div>
                  <label htmlFor="op-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isSetup ? 'New Operator Passphrase (min 8 chars)' : 'Operator Passphrase'}
                  </label>
                  <input
                    id="op-pass"
                    type="password"
                    autoFocus
                    required
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Enter operator passphrase..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                {isSetup && (
                  <div>
                    <label htmlFor="op-pass-confirm" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Confirm Passphrase
                    </label>
                    <input
                      id="op-pass-confirm"
                      type="password"
                      required
                      value={confirmPass}
                      onChange={(e) => setConfirmPass(e.target.value)}
                      placeholder="Confirm operator passphrase..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                )}
              </div>

              {error && <p className="text-xs text-red-600 dark:text-red-400 font-medium">{error}</p>}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono text-slate-400">
                  {accessStatus?.configured_via === 'env' ? 'env: TRUSTCHAIN_ADMIN_PASSWORD' : 'scrypt + HMAC-SHA256'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Continue Read-Only
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>{busy ? 'Verifying...' : isSetup ? 'Save & Unlock' : 'Unlock'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
