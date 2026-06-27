import { memo } from 'react';
import FadeClip from '../../common/FadeClip';
/** Renders a task checklist with visual completion indicators (filled/outlined circles). */

export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
}

interface TodoToolProps {
  tasks: TodoItem[];
}

const TodoTool = ({ tasks }: TodoToolProps) => {
  return (
    <div className="w-full rounded-xl bg-black text-[#A0A0A0] p-2.5 font-mono text-[11px] flex flex-col gap-2">
      <div className="text-[#A0A0A0] italic text-[11px]">Todo</div>
      <div className="flex flex-col gap-1.5">
        {tasks.map((task) => (
          <div key={task.id} className="flex items-center gap-2">
            <div className={`
              w-2.5 h-2.5 rounded-full shrink-0
              ${task.completed
                ? 'bg-[#00D100]'
                : 'border border-[#666666] bg-transparent'
              }
            `} />
            <FadeClip className="text-white text-[11px] leading-tight flex-1 min-w-0">
              {task.text}
            </FadeClip>
          </div>
        ))}
      </div>
    </div>
  );
};

export default memo(TodoTool);
