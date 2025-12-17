import { useTheme } from '../../context/ThemeContext';

// Import Icons
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import MicWhite from '../../assets/mic-white.svg';
import MicBlack from '../../assets/mic-black.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';

const WelcomeInput = () => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  // Logic to swap icons
  const plusIcon = isDark ? PlusWhite : PlusBlack;
  const micIcon = isDark ? MicWhite : MicBlack;
  // Note: The arrow inside the circle. 
  // In Dark mode (Circle is dark grey), arrow is usually white.
  // In Light mode (Circle is green #B9E0A6), arrow is likely black or white? 
  // Based on your filename 'upparrow-black', I assume it's black for light mode.
  const arrowIcon = isDark ? UpArrowWhite : UpArrowBlack;

  return (
    <div className="flex flex-col items-center w-full px-4">
      
      {/* 1. Welcome Text */}
      {/* Font: Segoe Script. Size approximate based on H:82 */}
      <h1 className="
        font-segoe text-4xl md:text-5xl mb-8
        text-light-text-primary dark:text-white 
        transition-colors duration-200
        text-center
      ">
        Welcome, mev
      </h1>

      {/* 2. Input Box Container */}
      {/* Fixed dimensions: W:837, H:170 (max-width for responsiveness) */}
      <div className={`
        relative w-full max-w-[700px] h-[120px] rounded-[30px]
        transition-all duration-200
        bg-light-input dark:bg-dark-input
        ${!isDark ? 'border border-light-stroke/40' : ''} 
      `}>
        
        {/* Text Area */}
        <textarea 
          placeholder="Ask Anything"
          className="
            w-full h-full bg-transparent resize-none outline-none 
            pt-5 px-8 text-sm font-sans-collection
            placeholder-light-text-secondary dark:placeholder-dark-text-secondary
            text-light-text-primary dark:text-white
          "
        />

        {/* --- Bottom Icons Group --- */}
        
        {/* Plus Icon (Bottom Left) */}
        <button className="absolute left-[34px] bottom-[20px] hover:opacity-70 transition-opacity">
          <img src={plusIcon} alt="Add" className="w-[20px] h-[20px]" />
        </button>

        {/* Right Side Tools Group */}
        <div className="absolute right-[20px] bottom-[10px] flex items-center gap-[25px]">
          
          {/* Mic Icon */}
          <button className="hover:opacity-70 transition-opacity">
             <img src={micIcon} alt="Mic" className="w-[20px] h-[20px]" />
          </button>

          {/* Send Button (Circle + Arrow) */}
          <button className="
            w-[40px] h-[40px] rounded-full flex items-center justify-center
            bg-light-stroke dark:bg-dark-circle-bg
            transition-colors duration-200 active:scale-95
          ">
            <img src={arrowIcon} alt="Send" className="w-[20px] h-[20px]" />
          </button>

        </div>

      </div>
    </div>
  );
};

export default WelcomeInput;