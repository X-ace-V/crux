import { useState, useRef, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext';
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import MicWhite from '../../assets/mic-white.svg';
import MicBlack from '../../assets/mic-black.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';

const WelcomeInput = () => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [inputText, setInputText] = useState('');
  
  // State to control the dynamic height of the box
  const [boxHeight, setBoxHeight] = useState(120);
  
  // Ref to measure the textarea content
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const hasText = inputText.trim().length > 0;

  // --- Logic to determine Icons and Colors ---
  const plusIcon = isDark ? PlusWhite : PlusBlack;
  const micIcon = isDark ? MicWhite : MicBlack;
  
  let currentArrowIcon;
  if (isDark) {
    currentArrowIcon = hasText ? UpArrowBlack : UpArrowWhite;
  } else {
    currentArrowIcon = UpArrowBlack;
  }

  let sendButtonBg;
  if (isDark) {
    sendButtonBg = hasText ? 'bg-white' : 'bg-dark-circle-bg';
  } else {
    sendButtonBg = hasText ? 'bg-light-stroke' : 'bg-[#E6FADE]';
  }

  // --- Resize Logic ---
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    // 1. FAST PATH: If text is empty, force reset to 120px immediately.
    if (inputText === '') {
      setBoxHeight(120);
      return;
    }

    // 2. Shrink to 'auto' to correctly calculate the new smaller size
    // We use 'auto' instead of '0px' to respect padding
    textarea.style.height = 'auto';

    // 3. Measure Content
    const contentHeight = textarea.scrollHeight;

    // 4. Reset to 100% to ensure it fills the flex container layout
    textarea.style.height = '100%';

    // 5. Calculate & Clamp
    // Content Height + Footer (40px)
    const totalHeight = contentHeight + 40;
    const finalHeight = Math.min(Math.max(totalHeight, 120), 200);

    setBoxHeight(finalHeight);

  }, [inputText]);

  return (
    <div className="flex flex-col items-center w-full px-4">
      
      {/* 1. Welcome Text */}
      <h1 className="
        font-segoe text-4xl md:text-5xl mb-8
        text-light-text-primary dark:text-white 
        transition-colors duration-200
        text-center z-0
      ">
        Welcome, mev
      </h1>

      {/* WRAPPER */}
      <div className="relative w-full max-w-[700px] h-[120px]">
        
        {/* INPUT BUBBLE */}
        <div 
          style={{ height: `${boxHeight}px` }}
          className={`
            absolute bottom-0 w-full rounded-[30px] z-10 flex flex-col overflow-hidden
            transition-all duration-100 ease-out
            bg-light-input dark:bg-dark-input
            ${!isDark ? 'border border-light-stroke/40' : ''} 
          `}
        >
          
          {/* TOP SECTION: Text Area */}
          <textarea 
            ref={textareaRef}
            placeholder="Ask Anything"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            // Inline style forces cursor size to be consistent (20px)
            style={{ lineHeight: '20px' }}
            className="
              w-full flex-1 bg-transparent resize-none outline-none 
              pt-5 px-8 text-sm font-sans-collection
              placeholder-light-text-secondary dark:placeholder-dark-text-secondary
              text-light-text-primary dark:text-white
              no-scrollbar overflow-y-auto z-10
            "
          />

          {/* GRADIENT FADE OVERLAY */}
          <div className="
            absolute bottom-[50px] left-0 w-full h-[20px] z-20 pointer-events-none
            bg-gradient-to-b from-transparent to-light-input dark:to-dark-input
          " />

          {/* BOTTOM SECTION: Footer Toolbar */}
          <div className="h-[50px] w-full flex items-center justify-between px-[20px] shrink-0 z-30 bg-light-input dark:bg-dark-input">
            
            {/* Left: Plus Icon */}
            <button 
              className="
              w-[40px] h-[40px] rounded-full flex items-center justify-center
              transition-colors duration-200 cursor-pointer
              hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg"
            >
              <img src={plusIcon} alt="Add" className="w-[20px] h-[20px]" />
            </button>

            {/* Right: Mic & Send */}
            <div className="flex items-center gap-[25px]">
              
              {/* Mic Icon */}
              <button 
                className="
                w-[40px] h-[40px] rounded-full flex items-center justify-center
                transition-colors duration-200 cursor-pointer
                hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg"
              >
                 <img src={micIcon} alt="Mic" className="w-[20px] h-[20px]" />
              </button>

              {/* Send Button */}
              <button className={`
                w-[40px] h-[40px] rounded-full flex items-center justify-center
                transition-colors duration-200 active:scale-95
                ${sendButtonBg}
              `}>
                <img src={currentArrowIcon} alt="Send" className="w-[20px] h-[20px]" />
              </button>

            </div>

          </div>

        </div>
      </div>
    </div>
  );
};

export default WelcomeInput;