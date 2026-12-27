import React from 'react';
import {
  Home,
  Package,
  Image as ImageIcon,
  Box,
  Music,
  RefreshCw,
  ShieldCheck,
  HelpCircle,
} from 'lucide-react';
import { NavTab } from '../types/gorilla';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  hasUpdateWarning: boolean;
  onOpenHowToUse: () => void;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'mods', label: 'Mods', icon: Package },
  { id: 'images-ai', label: 'Images & AI Face', icon: ImageIcon },
  { id: 'media', label: 'Music & Video', icon: Music },
  { id: 'builder-3d', label: '3D & Wrestler Builder', icon: Box },
  { id: 'updates', label: 'Updates', icon: RefreshCw },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  hasUpdateWarning,
  onOpenHowToUse,
}) => {
  return (
    <aside className="w-60 bg-[#1C1C1C] border-r border-white/[0.06] flex flex-col justify-between py-4 px-3 shrink-0 select-none">
      <nav className="space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`relative w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[13.5px] font-medium transition-all duration-150 ${
                isActive
                  ? 'bg-white/[0.08] text-white shadow-sm'
                  : 'text-white/70 hover:bg-white/[0.04] hover:text-white'
              }`}
            >
              {isActive && (
                <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#60CDFF]" />
              )}
              <Icon
                className={`w-[18px] h-[18px] shrink-0 ${
                  isActive ? 'text-[#60CDFF]' : 'text-white/60'
                }`}
              />
              <span className="truncate">{item.label}</span>
              {item.id === 'updates' && hasUpdateWarning && (
                <span
                  title="New Build ID detected"
                  className="ml-auto w-2 h-2 rounded-full bg-[#FCE100]"
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="space-y-2.5">
        <button
          type="button"
          onClick={onOpenHowToUse}
          className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-semibold text-white/85 transition-colors"
        >
          <HelpCircle className="w-4 h-4 text-[#60CDFF] shrink-0" />
          <span>How to use</span>
        </button>

        <div className="px-3 py-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
          <div className="flex items-center gap-2 text-xs font-medium text-white/80">
            <ShieldCheck className="w-4 h-4 text-[#6CCB5F] shrink-0" />
            <span>100% Private & Local</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-white/50">
            Everything runs offline on your PC. Your saves stay backed up automatically.
          </p>
        </div>
      </div>
    </aside>
  );
};
