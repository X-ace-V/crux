import { useEnvironment } from '../../context/EnvironmentContext';
import SidebarHeader from './SidebarHeader';
import SidebarNavigation from './SidebarNavigation';
import ChatHistoryList from './ChatHistoryList';
import SidebarFooter from './SidebarFooter';

const Sidebar = () => {
  const { isSidebarExpanded, setSidebarExpanded } = useEnvironment();

  const handleSidebarClick = () => {
    if (!isSidebarExpanded) {
      setSidebarExpanded(true);
    }
  };

  const handleCollapse = (e: React.MouseEvent) => {
    e.stopPropagation(); 
    setSidebarExpanded(false);
  };

  return (
    <aside 
      onClick={handleSidebarClick}
      className={`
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

      {/* Spacer / History Area */}
      {isSidebarExpanded ? (
        <ChatHistoryList isExpanded={isSidebarExpanded} />
      ) : (
        <div className="grow" />
      )}

      <SidebarFooter 
        isExpanded={isSidebarExpanded} 
      />
    </aside>
  );
};

export default Sidebar;