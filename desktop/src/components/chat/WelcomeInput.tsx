import { useState, useRef, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext';
import PlusMenu from './PlusMenu';
import AtMentionsDropdown from './AtMentionsDropdown';
import WebSearchCapsule from './WebSearchCapsule';
import SearchModeMenu from './SearchModeMenu';
import PlusWhite from '../../assets/plus-white.svg';
import PlusBlack from '../../assets/plus-black.svg';
import MicWhite from '../../assets/mic-white.svg';
import MicBlack from '../../assets/mic-black.svg';
import UpArrowWhite from '../../assets/uparrow-white.svg';
import UpArrowBlack from '../../assets/uparrow-black.svg';
import { useLocation } from 'react-router-dom';
import CoworkCapsule from '../cowork/CoworkCapsule';

interface WelcomeInputProps {
  onSendMessage?: (text: string, mode?: string) => void;
  isChatMode?: boolean;
}

const WelcomeInput = ({ onSendMessage, isChatMode = false }: WelcomeInputProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // --- STATE ---
  const [inputText, setInputText] = useState('');
  const [boxHeight, setBoxHeight] = useState(120);

  // Menu States
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isAtMenuOpen, setIsAtMenuOpen] = useState(false);

  // Search Mode States
  const [activeMode, setActiveMode] = useState<string | null>(null); // 'web' | null
  const [searchMode, setSearchMode] = useState<string>('instant');   // 'instant'|'deep'|'finance'|'academic'
  const [isSearchMenuOpen, setIsSearchMenuOpen] = useState(false);

  // cowork mode
  const location = useLocation();
  const isCowork = location.pathname.includes('/cowork');
  const [coworkMode, setCoworkMode] = useState<'build' | 'plan'>('build');


  const hasText = inputText.trim().length > 0;

  // --- ICONS LOGIC ---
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

  // --- HANDLERS ---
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

  const activateMode = (mode: string) => {
    if (mode === 'web') {
      setActiveMode('web');
    } else if (mode === 'agent') {
      setActiveMode('agent');
    } else {
      setActiveMode(mode);
    }

    setIsPlusMenuOpen(false);
    setIsAtMenuOpen(false);

    if (inputText.endsWith('@')) {
      setInputText(prev => prev.slice(0, -1));
    }
    textareaRef.current?.focus();
  };

  const removeMode = () => {
    setActiveMode(null);
    setIsSearchMenuOpen(false);
    textareaRef.current?.focus();
  };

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

  const handleSend = () => {
    if (!hasText || !onSendMessage) return;

    // Determine mode to send:
    let modeToSend: string | undefined = undefined;
  
    if (activeMode === 'web') {
      modeToSend = searchMode;
    } else if (activeMode === 'agent') {
      modeToSend = 'agent';
    }

    onSendMessage(inputText, modeToSend);
    
    // Reset input but keep activeMode and searchMode for continuous web searching
    setInputText('');
    setIsSearchMenuOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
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

      <div className="relative w-full max-w-200 h-30">

        {/* --- POPUPS --- */}
        <PlusMenu
          isOpen={isPlusMenuOpen}
          onClose={() => setIsPlusMenuOpen(false)}
          onSelectMode={activateMode}
          onUpload={() => console.log('Upload clicked')}
        />

        <SearchModeMenu
          isOpen={isSearchMenuOpen}
          onClose={() => setIsSearchMenuOpen(false)}
          currentMode={searchMode}
          onSelect={setSearchMode}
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

          <textarea
            ref={textareaRef}
            placeholder={activeMode ? "Ask anything..." : "Ask   anything"}
            value={inputText}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            style={{ paddingLeft: '24px' }}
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
            absolute bottom-12.5 left-0 w-full h-5 z-20 pointer-events-none
            bg-linear-to-b from-transparent to-light-input dark:to-dark-input
          " />

          {/* BOTTOM SECTION: Footer Toolbar */}
          <div className="h-14 w-full flex items-center justify-between px-2.5 shrink-0 z-30 bg-light-input dark:bg-dark-input mb-1">

            {/* Left: Capsule or Plus Button */}
            <div className="flex items-center gap-2">
              {isCowork ? (                  
                  <CoworkCapsule 
                    isDark={isDark}
                    mode={coworkMode}
                    onToggleMode={() => setCoworkMode(prev => prev === 'build' ? 'plan' : 'build')}
                    onUpload={() => console.log('Upload clicked')}
                  />
              ) : activeMode ? (
                <WebSearchCapsule
                  isDark={isDark}
                  isMenuOpen={isPlusMenuOpen}
                  currentSearchMode={searchMode}
                  activeMode={activeMode}
                  onToggleMenu={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                  onCloseMode={removeMode}
                  onToggleSearchMenu={() => setIsSearchMenuOpen(!isSearchMenuOpen)}
                />
              ) : (
                <button
                  onClick={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                  className={`
                    w-10 h-10 rounded-full flex items-center justify-center
                    transition-all duration-200 cursor-pointer
                    hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg
                    ${isPlusMenuOpen ? (isDark ? 'bg-dark-circle-bg' : 'bg-[#E6FADE]') : ''}
                  `}
                >
                  <img
                    src={plusIcon}
                    alt="Add"
                    className={`w-5 h-5 transition-transform duration-200 ${isPlusMenuOpen ? 'rotate-45' : ''}`}
                  />
                </button>
              )}
            </div>

            {/* Right: Tools & Send */}
            <div className="flex items-center gap-1.25">

              <button
                className="
                w-10 h-10 rounded-full flex items-center justify-center
                transition-colors duration-200 cursor-pointer
                hover:bg-[#E6FADE] dark:hover:bg-dark-circle-bg"
              >
                <img src={micIcon} alt="Mic" className="w-5 h-5" />
              </button>

              <button
                onClick={handleSend}
                className={`
                w-10 h-10 rounded-full flex items-center justify-center
                transition-colors duration-200 active:scale-95
                ${sendButtonBg}
              `}>
                <img src={currentArrowIcon} alt="Send" className="w-5 h-5" />
              </button>

            </div>

          </div>

        </div>
      </div>
    </div>
  );
};

export default WelcomeInput;