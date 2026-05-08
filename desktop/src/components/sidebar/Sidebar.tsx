import { memo } from 'react';
import { useEnvironment } from '../../context/EnvironmentContext';
import SidebarHeader from './SidebarHeader';
import SidebarNavigation from './SidebarNavigation';
import ChatHistoryList from './ChatHistoryList';
import SidebarFooter from './SidebarFooter';
import useIsMobile from '../../hooks/useIsMobile';

const Sidebar = () => {
  const { isSidebarExpanded, setSidebarExpanded } = useEnvironment();
  const isMobile = useIsMobile();

  const handleSidebarClick = () => {
    if (!isSidebarExpanded && !isMobile) {
      setSidebarExpanded(true);
    }
  };

  const handleCollapse = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSidebarExpanded(false);
  };

  // Mobile: overlay drawer sidebar
  if (isMobile) {
    return (
      <>
        {/* Backdrop */}
        <div
          className={`
            fixed inset-0 bg-black/50 z-55 transition-opacity duration-300
            ${isSidebarExpanded ? 'opacity-100' : 'opacity-0 pointer-events-none'}
          `}
          onClick={() => setSidebarExpanded(false)}
        />

        {/* Drawer */}
        <aside
          className={`
            glass-surface
            fixed top-0 left-0 h-full z-60 w-[70%] max-w-70
            bg-light-sidebar dark:bg-dark-sidebar
            border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20
            transition-transform duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1.0)]
            ${isSidebarExpanded ? 'translate-x-0' : '-translate-x-full'}
            flex flex-col overflow-hidden
          `}
        >
          <SidebarHeader isExpanded={true} onCollapse={handleCollapse} />
          <SidebarNavigation isExpanded={true} />
          <ChatHistoryList isExpanded={true} />
          <SidebarFooter isExpanded={true} />
        </aside>
      </>
    );
  }

  // Desktop: current inline sidebar behavior
  return (
    <aside
      onClick={handleSidebarClick}
      className={`
        glass-surface
        h-full flex flex-col z-50 shrink-0
        bg-light-sidebar dark:bg-dark-sidebar
        border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20
        transition-[width] duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1.0)]
        ${isSidebarExpanded ? 'w-65' : 'w-11.5 cursor-pointer'}
        overflow-hidden
      `}
    >
      <SidebarHeader
        isExpanded={isSidebarExpanded}
        onCollapse={handleCollapse}
      />

      <SidebarNavigation
        isExpanded={isSidebarExpanded}
      />

      {/* Spacer / History Area — always mounted to preserve fetch state */}
      <ChatHistoryList isExpanded={isSidebarExpanded} />

      <SidebarFooter
        isExpanded={isSidebarExpanded}
      />
    </aside>
  );
};

export default memo(Sidebar);
