import { useRef } from 'react';

const DEFAULT_LENGTH = 6;

interface OtpCodeInputProps {
  // Digits per box; may be shorter than `length` (missing entries render empty).
  value: string[];
  // Receives the full length-sized digit array on every edit (type, clear, paste).
  onChange: (next: string[]) => void;
  length?: number;
  containerClassName: string;
  inputClassName: string;
  // Hint the first box for OS one-time-code autofill.
  oneTimeCode?: boolean;
  // Render filled boxes as password-style discs.
  maskFilled?: boolean;
  // A paste with no digits clears the code instead of being ignored.
  clearOnEmptyPaste?: boolean;
}

const OtpCodeInput = ({
  value,
  onChange,
  length = DEFAULT_LENGTH,
  containerClassName,
  inputClassName,
  oneTimeCode = false,
  maskFilled = false,
  clearOnEmptyPaste = false,
}: OtpCodeInputProps) => {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const digitAt = (index: number): string => value[index] ?? '';

  const handleChange = (index: number, raw: string) => {
    const digit = raw.replace(/\D/g, '').slice(-1);
    const next = Array.from({ length }, (_, i) => digitAt(i));
    next[index] = digit;
    onChange(next);
    if (digit && index < length - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Backspace') return;
    if (digitAt(index)) return;
    if (index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted && !clearOnEmptyPaste) return;
    const next = Array<string>(length).fill('');
    pasted.split('').forEach((digit, index) => {
      next[index] = digit;
    });
    onChange(next);
    const focusIndex = Math.min(pasted.length, length - 1);
    requestAnimationFrame(() => inputRefs.current[focusIndex]?.focus());
  };

  return (
    <div className={containerClassName} aria-label="Verification code">
      {Array.from({ length }).map((_, index) => (
        <input
          key={index}
          ref={(el) => { inputRefs.current[index] = el; }}
          type="text"
          inputMode="numeric"
          autoComplete={oneTimeCode ? (index === 0 ? 'one-time-code' : 'off') : undefined}
          pattern="[0-9]*"
          maxLength={1}
          value={digitAt(index)}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          autoFocus={index === 0}
          aria-label={`Digit ${index + 1}`}
          className={inputClassName}
          style={
            maskFilled
              ? ({ WebkitTextSecurity: digitAt(index) ? 'disc' : 'none' } as React.CSSProperties)
              : undefined
          }
        />
      ))}
    </div>
  );
};

export default OtpCodeInput;
