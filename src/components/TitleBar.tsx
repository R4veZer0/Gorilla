import React from 'react';
import gorillaLogo from '../assets/gorilla-mark-light.svg';

export const TitleBar: React.FC = () => {
  return (
    <header className="app-drag h-10 bg-[#1C1C1C] border-b border-white/[0.06] flex items-center justify-between px-4 select-none shrink-0">
      <div className="flex items-center gap-2.5">
        <img
          src={gorillaLogo}
          alt="Gorilla Studio"
          className="w-5 h-5 object-contain shrink-0 drop-shadow-sm"
        />
        <span className="text-[13px] font-semibold tracking-tight text-white/95">
          Gorilla Studio
        </span>
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#60CDFF]/15 text-[#60CDFF]">
          Version 1.22
        </span>
        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/[0.06] text-white/60">
          WWE 2K26 v1.22 • Build 27225470
        </span>
      </div>
      {/* Right side reserved for native Windows 11 titleBarOverlay controls */}
      <div className="w-36" />
    </header>
  );
};
