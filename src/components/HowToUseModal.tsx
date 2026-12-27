import React, { useEffect, useState } from 'react';
import { HelpCircle, X, CheckCircle2 } from 'lucide-react';
import gorillaMark from '../assets/gorilla-mark-light.svg';

interface HowToUseModalProps {
  open: boolean;
  initialDontShowAgain?: boolean;
  onClose: (dontShowAgain: boolean) => void;
}

const STEPS = [
  {
    title: '1. Verify Game Folder & Check Loader Conflicts',
    body: 'Gorilla auto-detects your Steam WWE 2K26 folder. Check System Requirements on Home or Updates to quarantine any conflicting .ftrib/.dlp/.asi plugins before launching.',
  },
  {
    title: '2. Manual Folder Fallback (If Needed)',
    body: 'If Steam lives on another drive or you have multiple Steam accounts, use "Choose WWE 2K26 Folder", the SteamID dropdown, or "Choose Save Folder Manually" anytime.',
  },
  {
    title: '3. Visual C++ Runtime & Scoped Firewall UAC',
    body: 'If Visual C++ x64 is missing, click "Download from Microsoft" and then "Re-check". Clicking Go Offline / Go Online prompts a single Windows UAC dialog only for the firewall rule.',
  },
  {
    title: '4. Offline Unlocks & Custom Media Injection',
    body: 'Use Permanent Unlocks to unlock roster & CAS apparel into mods_override.cak, and Custom Music & Video Studio to inject .pck themes and entrance .bk2 screens.',
  },
  {
    title: '5. Switch Back Online Cleanly',
    body: 'Always click "Go Online / Unblock" (and remove/quarantine mod hooks if playing online modes) before connecting to official 2K servers.',
  },
];

export const HowToUseModal: React.FC<HowToUseModalProps> = ({
  open,
  initialDontShowAgain = false,
  onClose,
}) => {
  const [dontShowAgain, setDontShowAgain] = useState(initialDontShowAgain);

  useEffect(() => {
    setDontShowAgain(initialDontShowAgain);
  }, [initialDontShowAgain, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose(dontShowAgain);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, dontShowAgain, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-[#222222] border border-white/[0.12] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-[#1C1C1C]">
          <div className="flex items-center gap-3">
            <img src={gorillaMark} alt="Gorilla Studio" className="w-7 h-7 object-contain" />
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-[#60CDFF]" />
                <span>How to Use Gorilla Studio</span>
              </h3>
              <p className="text-[11px] text-white/55">
                Quick 5-step offline modding &amp; safety workflow for WWE 2K26
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onClose(dontShowAgain)}
            className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/[0.08]"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-3 max-h-[65vh] overflow-y-auto">
          {STEPS.map((step) => (
            <div
              key={step.title}
              className="rounded-xl bg-[#181818] border border-white/[0.06] p-3.5 flex items-start gap-3"
            >
              <CheckCircle2 className="w-4 h-4 text-[#6CCB5F] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-white">{step.title}</div>
                <p className="text-[11px] text-white/65 leading-relaxed">{step.body}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="px-6 py-4 border-t border-white/[0.08] bg-[#1C1C1C] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={dontShowAgain}
                onChange={(e) => setDontShowAgain(e.target.checked)}
                className="rounded border-white/25 bg-[#141414] text-[#6CCB5F] focus:ring-0"
              />
              <span>Don&apos;t show this again</span>
            </label>
            <div className="text-[10px] text-white/45">
              Created by R4veZer0 • Supported by Antigravity
            </div>
          </div>

          <button
            type="button"
            onClick={() => onClose(dontShowAgain)}
            className="px-5 py-2 rounded-xl bg-[#60CDFF] hover:bg-[#7AD6FF] text-[#111111] text-xs font-bold transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
