interface ModePillProps {
  mode: string;
}

const ModePill = ({ mode }: ModePillProps) => {
  // Formatting the text (e.g., 'web' -> '@web search')
  const label = mode === 'web' ? '@web search' : `@${mode}`;

  return (
    <div className="absolute top-[20px] left-[24px] z-20 flex items-center select-none pointer-events-none">
      <span className="text-[#0096FF] text-sm font-family-satoshi whitespace-nowrap">
        {label}
      </span>
    </div>
  );
};

export default ModePill;