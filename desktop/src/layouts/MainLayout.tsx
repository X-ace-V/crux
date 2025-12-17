import { Outlet } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import ThemeToggle from '../components/ThemeToggle'; // We will create this next

const MainLayout = () => {
  return (
    <div className="flex w-full h-screen bg-light-bg dark:bg-dark-bg transition-colors duration-200 overflow-hidden">
      
      {/* Left Sidebar (Fixed width) */}
      <Sidebar />

      {/* Main Content Area */}
      {/* We add ml-[66px] because the sidebar is fixed/absolute positioned */}
      <main className="flex-1 ml-[46px] h-full relative flex flex-col">
        
        {/* We place the Theme Toggle here or inside the specific pages. 
            Based on design, it's at Top Right. It's better to keep it global in Layout. */}
        <div className="absolute top-[26px] right-[26px] z-50">
           <ThemeToggle /> 
        </div>

        {/* This is where pages (Chat, Search) will be injected */}
        <Outlet />
      
      </main>
    </div>
  );
};

export default MainLayout;