import React from 'react';
import { Lock, LogIn, ShieldAlert } from 'lucide-react';
import { Language } from '../lib/i18n';

interface Props {
  open: boolean;
  lang: Language;
  onDeveloperLogin: () => void;
  zIndex?: number;
}

/**
 * Full-screen notice for clients while the document mode is `off`.
 * It deliberately leaves a way in for the developer account; once that
 * account signs in the parent hides the gate.
 *
 * The parent lifts the gate while its login modal is open (the modal sits
 * below this overlay), so the sign-in button just asks for that modal.
 */
export default function DeploymentGate({ open, lang, onDeveloperLogin, zIndex = 900 }: Props) {
  if (!open) return null;
  const isAr = lang === 'ar';
  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-5"
      style={{ zIndex, background: 'rgba(5,8,15,0.96)', backdropFilter: 'blur(8px)' }}
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="w-full max-w-md rounded-3xl border border-amber-500/30 bg-[#111827] shadow-2xl p-6 text-center">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 flex items-center justify-center">
          <Lock size={26} />
        </div>
        <h2 className="mt-4 text-xl font-black text-white">
          {isAr ? 'الموقع متوقف مؤقتاً' : 'The site is temporarily unavailable'}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-300 font-semibold">
          {isAr
            ? 'نجري تحديثاً أو صيانة على الخادم. يرجى المحاولة لاحقاً. حساب المطور يستطيع الدخول الآن.'
            : 'A server update or maintenance is in progress. Please try again later. The developer account can sign in now.'}
        </p>
        <div className="mt-4 flex items-center justify-center gap-2 text-[11px] font-bold text-amber-200/80">
          <ShieldAlert size={14} />
          {isAr ? 'وضع إيقاف الموقع مفعّل من لوحة المطور.' : 'The site-off mode is enabled from the developer panel.'}
        </div>
        <button
          type="button"
          onClick={onDeveloperLogin}
          className="mt-5 w-full flex items-center justify-center gap-2 rounded-xl bg-[#F59E0B] px-4 py-3 text-sm font-black text-black hover:brightness-110 transition-all"
        >
          <LogIn size={17} />
          {isAr ? 'دخول المطور' : 'Developer sign-in'}
        </button>
      </div>
    </div>
  );
}
