import ToolCard from './ToolCard';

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
    <ToolCard className="flex flex-col gap-2">
      
      {/* Header */}
      <div className="text-[#A0A0A0] italic text-[11px]">
        Todo
      </div>

      {/* Task List */}
      <div className="flex flex-col gap-1.5">
        {tasks.map((task) => (
          <div key={task.id} className="flex items-center gap-2">
            
            {/* Indicator Circle */}
            <div className={`
              w-2.5 h-2.5 rounded-full shrink-0
              ${task.completed 
                ? 'bg-[#00D100]' // Completed: Solid Green
                : 'border border-[#666666] bg-transparent' // Pending: Gray Ring
              }
            `} />

            {/* Task Text */}
            <span className="text-white text-[11px] leading-tight truncate">
              {task.text}
            </span>

          </div>
        ))}
      </div>

    </ToolCard>
  );
};

export default TodoTool;