const dummyHistory = [
  "Enable Neon Auth Explanation",
  "No Response",
  "No Response Given",
  "Why No ASMR Tingles",
  "Remove file/folder in Git",
  "Learning Prompting Basics",
  "React Component Design",
  "Agent Mode Debugging"
];

const ChatHistoryList = ({ isExpanded }: { isExpanded: boolean }) => {
  return (
    <div className={`
      flex-1 w-full overflow-y-auto custom-scrollbar px-3 py-4 mt-2
      transition-opacity duration-500 ease-in-out
      ${isExpanded ? 'opacity-100 delay-200' : 'opacity-0 pointer-events-none'}
    `}>
      <div className="text-xs font-semibold text-gray-500 mb-2 px-2">Your chats</div>
      <div className="flex flex-col gap-0.5">
        {dummyHistory.map((title, idx) => (
          <button 
            key={idx}
            className="text-left text-sm text-gray-700 dark:text-gray-300 hover:bg-[#CAE8BD] dark:hover:bg-dark-circle-bg px-2 py-2 rounded-lg truncate transition-colors cursor-pointer"
          >
            {title}
          </button>
        ))}
      </div>
    </div>
  );
};

export default ChatHistoryList;