import type { ReactNode } from 'react';

interface ToolCardProps {
  children: ReactNode;
  className?: string;
}

const ToolCard = ({ children, className = '' }: ToolCardProps) => {
  return (
    <div className={`
      w-full rounded-xl 
      bg-black 
      text-[#A0A0A0] 
      p-2.5 
      font-mono text-[11px]
      ${className}
    `}>
      {children}
    </div>
  );
};

export default ToolCard;