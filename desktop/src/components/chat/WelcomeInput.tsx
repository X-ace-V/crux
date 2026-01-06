import { useState, useRef, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext';
import PlusMenu from './PlusMenu';
import AtMentionsDropdown from './AtMentionsDropdown';
import ModePill from './ModePill';

// Assets
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import MicWhite from '../../assets/mic-white.svg';
import MicBlack from '../../assets/mic-black.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';
import InstantWhite from '../../assets/instant-white.svg';
import InstantBlack from '../../assets/instant-black.svg';

interface WelcomeInputProps {
  onSendMessage?: (text: string) => void;
  isChatMode?: boolean;
}

const WelcomeInput = ({ onSendMessage, isChatMode = false }: WelcomeInputProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // --- STATE ---
  const [inputText, setInputText] = useState('');
  const [boxHeight, setBoxHeight] = useState(120);
  
  // New Features State
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [activeMode, setActiveMode] = useState<string | null>(null); // 'web' | null
  const [isAtMenuOpen, setIsAtMenuOpen] = useState(false);

  const hasText = inputText.trim().length > 0;

  // --- ICONS LOGIC ---
  const plusIcon = isDark ? PlusWhite : PlusBlack;
  const micIcon = isDark ? MicWhite : MicBlack;
  const instantIcon = isDark ? InstantWhite : InstantBlack;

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

  // --- HANDLERS ---

  // 1. Text Change & At-Mention Trigger
  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setInputText(val);

    // Check for '@' trigger
    if (val.endsWith('@') && (val.length === 1 || val[val.length - 2] === ' ')) {
      setIsAtMenuOpen(true);
    } 
    else if (!val.includes('@')) {
      setIsAtMenuOpen(false);
    }
  };

  // 2. Mode Selection
  const activateMode = (mode: string) => {
    setActiveMode(mode);
    setIsPlusMenuOpen(false);
    setIsAtMenuOpen(false);
    
    // Remove '@' if it exists at the end of input
    if (inputText.endsWith('@')) {
      setInputText(prev => prev.slice(0, -1));
    }
    
    // Focus back on textarea
    textareaRef.current?.focus();
  };

  const removeMode = () => {
    setActiveMode(null);
    textareaRef.current?.focus();
  };

  // 3. Resize Logic
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    if (inputText === '') {
      setBoxHeight(120);
      return;
    }
    textarea.style.height = 'auto';
    const contentHeight = textarea.scrollHeight;
    textarea.style.height = '100%';
    const totalHeight = contentHeight + 40;
    const finalHeight = Math.min(Math.max(totalHeight, 120), 200);
    setBoxHeight(finalHeight);
  }, [inputText]);

  // 4. Send Logic
  const handleSend = () => {
    if (!hasText || !onSendMessage) return;
    
    // Combine Mode + Text logic here if needed for API
    onSendMessage(inputText);
    setInputText('');
    setActiveMode(null); 
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Handle Enter to Send
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
    
    // Handle Backspace to remove Mode
    if (e.key === 'Backspace' && inputText === '' && activeMode) {
      removeMode();
    }
  };

  return (
    <div className="flex flex-col items-center w-full px-4">
      
      {!isChatMode && (
        <h1 className="
          font-segoe text-4xl md:text-5xl mb-8
          text-light-text-primary dark:text-white 
          transition-colors duration-200
          text-center z-0
        ">
          Welcome, mev
        </h1>
      )}

      <div className="relative w-full max-w-[800px] h-[120px]">
        
        {/* --- POPUPS --- */}
        <PlusMenu 
          isOpen={isPlusMenuOpen} 
          onClose={() => setIsPlusMenuOpen(false)}
          onSelectMode={activateMode}
          onUpload={() => console.log('Upload clicked')}
        />

        {isAtMenuOpen && (
            <AtMentionsDropdown 
                onSelect={activateMode} 
                onClose={() => setIsAtMenuOpen(false)} 
            />
        )}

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
          
          {/* --- PILL OVERLAY (Text Only) --- */}
          {activeMode && (
            <ModePill mode={activeMode} />
          )}

          {/* TOP SECTION: Text Area */}
          <textarea 
            ref={textareaRef}
            placeholder={activeMode ? "" : "Ask   anything"}
            value={inputText}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            style={{
                // Padding adjustment: ~110px to clear "@web search" text
                paddingLeft: activeMode ? '110px' : '24px'
            }}
            className="
              w-full flex-1 bg-transparent resize-none outline-none 
              pt-5 pr-6 text-sm font-sans-collection
              placeholder-light-text-secondary dark:placeholder-dark-text-secondary
              text-light-text-primary dark:text-white
              no-scrollbar overflow-y-auto z-10
              transition-all duration-200
            "
          />

          <div className="
            absolute bottom-[50px] left-0 w-full h-[20px] z-20 pointer-events-none
            bg-gradient-to-b from-transparent to-light-input dark:to-dark-input
          " />

          {/* BOTTOM SECTION: Footer Toolbar */}
          <div className="h-[50px] w-full flex items-center justify-between px-[10px] shrink-0 z-30 bg-light-input dark:bg-dark-input">
            
            {/* Left: Plus Icon */}
            <button 
              onClick={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
              className={`
                w-[40px] h-[40px] rounded-full flex items-center justify-center
                transition-all duration-200 cursor-pointer
                hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg
                ${isPlusMenuOpen ? (isDark ? 'bg-dark-circle-bg' : 'bg-[#E6FADE]') : ''}
              `}
            >
              <img 
                src={plusIcon} 
                alt="Add" 
                className={`w-[20px] h-[20px] transition-transform duration-200 ${isPlusMenuOpen ? 'rotate-45' : ''}`} 
              />
            </button>

            {/* Right: Tools & Send */}
            <div className="flex items-center gap-[5px]">
              
              {/* Instant Search Icon (Only visible in 'web' mode) */}
              {activeMode === 'web' && (
                  <div className="w-[40px] h-[40px] flex items-center justify-center animate-fade-in">
                     <img src={instantIcon} alt="Instant" className="w-[20px] h-[20px]" />
                  </div>
              )}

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
              <button 
                onClick={handleSend}
                className={`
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