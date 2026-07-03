import { useEffect, useRef, useState, useMemo, useCallback, memo } from 'react';
import type { Message } from '../../types/chat';
import MessageBubble from './MessageBubble';
import CruxLogoLoader from './CruxLogoLoader';

interface ChatStreamProps {
  messages: Message[];
  isLoading?: boolean;
  /** Ref to the external scroll container managed by ChatPage. */
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  /** Current session ID, used to suppress auto-scroll during session switches. */
  sessionId?: string | null;
  /** Skip the first mount-time auto-scroll while ChatPage restores a saved scrollTop. */
  suppressInitialAutoScroll?: boolean;
}

interface Turn {
  key: string;
  startIndex: number;
  messages: Message[];
}

// Where a new turn's first (user) message lands below the scroll viewport top.
const TOP_PADDING = 32;
// Space already reserved at the bottom of the scroll container, below the chat
// content: ChatPage's `pb-35` (140px) clears the floating input, plus this
// component's inner `pb-4` (16px). Reserving the active turn to
// `clientHeight - TOP_PADDING - BOTTOM_INSET` makes "scrolled to the bottom"
// coincide with "new user message pinned at TOP_PADDING" — so the same
// bottom-follow that streams the answer also keeps the user message anchored.
const BOTTOM_INSET = 156;

const ChatStream = ({ messages, isLoading = false, scrollContainerRef, sessionId, suppressInitialAutoScroll = false }: ChatStreamProps) => {
  const bottomRef = useRef<HTMLDivElement>(null);
  const isUserNearBottom = useRef(!suppressInitialAutoScroll);
  const skipInitialAutoScroll = useRef(suppressInitialAutoScroll);
  const prevMessageCount = useRef(messages.length);
  const prevSessionIdRef = useRef(sessionId);
  const isSessionSwitch = useRef(false);
  const turnRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [lastTurnMinHeight, setLastTurnMinHeight] = useState(0);
  const pinRafRef = useRef<number | null>(null);
  // True while the follow-up pin animation runs, so the streaming-follow below
  // can't fight it. Bounded to the animation duration — not the whole turn.
  const isPinningRef = useRef(false);

  // Fixed-duration pin scroll. Uses easeOutCubic (fast start, gentle landing)
  // instead of the native ease-in-out — the native curve starts slowly, which
  // on the long travel of the first follow-up (chat scrolled near the top)
  // reads as "stuck, then slides". A constant duration also makes every
  // follow-up feel identical regardless of how far it has to travel.
  const animatePinScroll = useCallback((el: HTMLDivElement, to: number) => {
    if (pinRafRef.current !== null) cancelAnimationFrame(pinRafRef.current);
    const target = Math.max(0, Math.min(to, el.scrollHeight - el.clientHeight));
    const start = el.scrollTop;
    const delta = target - start;
    if (Math.abs(delta) < 1) {
      isPinningRef.current = false;
      return;
    }
    const duration = 320;
    const startTime = performance.now();
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
    isPinningRef.current = true;
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      el.scrollTop = start + delta * easeOutCubic(t);
      if (t < 1) {
        pinRafRef.current = requestAnimationFrame(step);
      } else {
        pinRafRef.current = null;
        isPinningRef.current = false;
      }
    };
    pinRafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => () => {
    if (pinRafRef.current !== null) cancelAnimationFrame(pinRafRef.current);
  }, []);

  // Let ChatPage restore the saved scroll position before streaming resumes auto-scroll.
  useEffect(() => {
    if (prevSessionIdRef.current !== sessionId) {
      isSessionSwitch.current = true;
      isUserNearBottom.current = false;
      if (pinRafRef.current !== null) {
        cancelAnimationFrame(pinRafRef.current);
        pinRafRef.current = null;
      }
      isPinningRef.current = false;
      prevMessageCount.current = messages.length;
      prevSessionIdRef.current = sessionId;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          isSessionSwitch.current = false;
        });
      });
    }
  }, [sessionId, messages.length]);

  // Track the scroll container's visible height so the last turn reserves
  // enough room below for the new user message to anchor near the top.
  useEffect(() => {
    const el = scrollContainerRef?.current;
    if (!el) {
      setLastTurnMinHeight(0);
      return;
    }
    const update = () => {
      setLastTurnMinHeight(Math.max(0, el.clientHeight - TOP_PADDING - BOTTOM_INSET));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollContainerRef]);

  // Follow the external scroll container so the chat view can decide when auto-scroll is still welcome.
  // Scrolling up past the threshold (e.g. to read history) flips this false and
  // stops the bottom-follow until the user returns to the tail.
  useEffect(() => {
    const el = scrollContainerRef?.current;
    if (!el) return;

    const handleScroll = () => {
      const threshold = 150;
      isUserNearBottom.current =
        el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  }, [scrollContainerRef]);

  // Group consecutive messages into turns. A turn begins on each user message
  // and includes every following agent message until the next user turn.
  const turns = useMemo<Turn[]>(() => {
    const result: Turn[] = [];
    let current: Turn | null = null;
    messages.forEach((msg, idx) => {
      // Suffix the absolute index so the turn key is unique even if two user
      // messages somehow carry the same messageId. idx is stable (chat is
      // append-only), so the turn's ref/pin identity survives streaming.
      const turnKey = `${msg.messageId || msg.role}-${idx}`;
      if (msg.role === 'user') {
        if (current) result.push(current);
        current = { key: turnKey, startIndex: idx, messages: [msg] };
      } else if (current) {
        current.messages.push(msg);
      } else {
        // Stray agent message at the very start — start a turn for it so we
        // don't drop the message.
        current = { key: turnKey, startIndex: idx, messages: [msg] };
      }
    });
    if (current) result.push(current);
    return result;
  }, [messages]);

  useEffect(() => {
    if (skipInitialAutoScroll.current || isSessionSwitch.current) {
      skipInitialAutoScroll.current = false;
      prevMessageCount.current = messages.length;
      return;
    }

    const isNewUserMessage =
      messages.length > prevMessageCount.current &&
      messages[messages.length - 1]?.role === 'user';
    const wasEmpty = prevMessageCount.current === 0;
    prevMessageCount.current = messages.length;

    if (isNewUserMessage) {
      const container = scrollContainerRef?.current;
      const lastTurn = turns[turns.length - 1];

      // First-ever message in a fresh chat: keep the welcome→chat transition
      // anchored at the bottom — there's no prior content to slide upward.
      if (wasEmpty || turns.length <= 1 || !container || !lastTurn) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
        isUserNearBottom.current = true;
        return;
      }

      // Follow-up message: slide the previous conversation up and pin the new
      // user message near the top. One frame so the freshly-applied reserved
      // min-height is committed to layout before we measure and scroll.
      const pinKey = lastTurn.key;
      isPinningRef.current = true; // claim immediately so streaming-follow yields
      requestAnimationFrame(() => {
        const el = scrollContainerRef?.current;
        const turnEl = turnRefs.current.get(pinKey);
        if (!el || !turnEl) {
          isPinningRef.current = false;
          return;
        }
        const target =
          el.scrollTop +
          (turnEl.getBoundingClientRect().top - el.getBoundingClientRect().top) -
          TOP_PADDING;
        animatePinScroll(el, target);
        // The pin position coincides with the bottom of the reserved space,
        // so let streaming output keep following from here.
        isUserNearBottom.current = true;
      });
      return;
    }

    // Streaming continuation — keep the latest output in view while the user is
    // reading the tail. While the answer is shorter than the reserved space,
    // "scroll to bottom" doesn't move anything (the user message stays pinned);
    // once it grows past the viewport the view follows and the message slides up.
    // Yields while a pin animation is in flight so the two don't fight.
    if (!isPinningRef.current && isUserNearBottom.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isLoading, turns, scrollContainerRef, animatePinScroll]);

  return (
    <div className="flex-1 w-full overflow-y-auto custom-scrollbar px-4">
      <div className="w-full max-w-200 mx-auto pt-8 pb-4">
        {isLoading && messages.length === 0 ? (
          <div className="flex flex-col gap-6">
            <div className="flex justify-end">
              <div className="w-[30%] h-12 rounded-[20px] bg-[#DBDBDB] dark:bg-dark-circle-bg overflow-hidden relative">
                <div className="absolute inset-0 shimmer" />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {[100, 85, 90, 75, 95, 60, 80, 70, 88, 45].map((width, j) => (
                <div
                  key={j}
                  className="h-4 rounded bg-[#DBDBDB] dark:bg-dark-circle-bg overflow-hidden relative"
                  style={{ width: `${width}%` }}
                >
                  <div className="absolute inset-0 shimmer" />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <>
            {turns.map((turn, turnIdx) => {
              const isLastTurn = turnIdx === turns.length - 1;
              const isFirstTurn = turnIdx === 0;
              const lastMessage = turn.messages[turn.messages.length - 1];
              const showLoader = isLoading && isLastTurn && lastMessage.role === 'user';
              // Reserve roughly a viewport's worth of room under the active
              // follow-up turn so the new user message can land near the top.
              // Skip the very first turn so a fresh chat doesn't grow a huge
              // empty area beneath its initial answer.
              const turnStyle =
                isLastTurn && !isFirstTurn && lastTurnMinHeight > 0
                  ? { minHeight: `${lastTurnMinHeight}px` }
                  : undefined;
              return (
                <div
                  key={turn.key}
                  ref={(node) => {
                    if (node) turnRefs.current.set(turn.key, node);
                    else turnRefs.current.delete(turn.key);
                  }}
                  style={turnStyle}
                >
                  {turn.messages.map((msg, i) => {
                    const idx = turn.startIndex + i;
                    // messageId is NOT unique among a turn's messages: parallel
                    // subagents and resumed/handed-off streams can spawn multiple
                    // agent bubbles that share one backend messageId. Suffix the
                    // absolute index so React keys are always unique (idx is stable
                    // per message — append-only — so the streaming bubble never
                    // remounts). Keep the raw id on the data attribute so
                    // ChatPage's scroll-anchor lookup still resolves it.
                    const messageId = msg.messageId || `${msg.role}-${idx}`;
                    return (
                      <div key={`${messageId}-${idx}`} data-chat-message-key={messageId}>
                        <MessageBubble message={msg} />
                      </div>
                    );
                  })}
                  {showLoader && <CruxLogoLoader />}
                </div>
              );
            })}
          </>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  );
};

export default memo(ChatStream);
