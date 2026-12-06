import { useRef } from 'react';
import type { KeyboardEvent } from 'react';

interface CodeEditorProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  placeholder?: string;
}

export function CodeEditor({
  id,
  value,
  onChange,
  ariaLabel,
  disabled = false,
  placeholder,
}: CodeEditorProps) {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const lines = value.split('\n');
  const lineCount = Math.max(1, lines.length);
  const byteCount = new TextEncoder().encode(value).length;

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const nextValue = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(nextValue);
      requestAnimationFrame(() => {
        target.selectionStart = start + 2;
        target.selectionEnd = start + 2;
      });
    }
  }

  return (
    <div className="code-editor-wrap">
      <div className="code-editor-shell">
        <div ref={gutterRef} className="code-editor-gutter" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx + 1} className="code-editor-linenum">
              {idx + 1}
            </div>
          ))}
        </div>
        <textarea
          id={id}
          className="code-editor-textarea"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onScroll={(e) => {
            if (gutterRef.current) {
              gutterRef.current.scrollTop = e.currentTarget.scrollTop;
            }
          }}
          aria-label={ariaLabel}
          disabled={disabled}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
      </div>
      <div className="code-editor-meta muted">
        <span>C++17 · {lineCount} lines</span>
        <span>{byteCount.toLocaleString()} / 65,536 bytes</span>
      </div>
    </div>
  );
}
