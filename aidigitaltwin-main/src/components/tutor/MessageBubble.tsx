import React, { type ReactNode } from 'react';

export interface MessageBubbleProps {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Renders limited inline formatting (**bold** and `code`) strictly as React text nodes.
 * Never parses HTML, never uses dangerouslySetInnerHTML, and never emits dynamic href/src
 * attributes from untrusted text, ensuring raw <script> and attributes display safely as text.
 */
function renderSafeInlineText(line: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIndex = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      tokens.push(
        <strong key={`b-${keyIndex++}`} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      tokens.push(
        <code
          key={`c-${keyIndex++}`}
          className="px-1 py-0.5 rounded bg-paper-2/80 text-ink-0 font-mono text-[12px]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      tokens.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }

  return tokens.length > 0 ? tokens : [line];
}

export function MessageBubble({ role, content }: MessageBubbleProps) {
  const safeContent = typeof content === 'string' ? content : '';
  const isUser = role === 'user';
  const lines = safeContent.split(/\r?\n/);

  return (
    <div
      data-role={role}
      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
    >
      <div
        className={`max-w-[85%] rounded-md px-4 py-3 text-sm leading-relaxed space-y-2 border ${
          isUser
            ? 'bg-terracotta text-paper-0 border-terracotta'
            : 'bg-paper-0 text-ink-0 border-paper-3'
        }`}
      >
        <div
          className={`font-mono text-[10px] uppercase tracking-widest ${
            isUser ? 'text-paper-1/90' : 'text-terracotta'
          }`}
        >
          {isUser ? 'You' : 'AI Tutor'}
        </div>
        <div className="space-y-1.5 break-words">
          {lines.map((line, index) => {
            if (!line.trim()) {
              return <div key={`sp-${index}`} className="h-1" aria-hidden="true" />;
            }
            const bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
            if (bulletMatch) {
              return (
                <div key={`li-${index}`} className="flex items-start gap-2 pl-1">
                  <span aria-hidden="true" className="select-none">•</span>
                  <span>{renderSafeInlineText(bulletMatch[1])}</span>
                </div>
              );
            }
            return (
              <p key={`p-${index}`} className="whitespace-pre-wrap">
                {renderSafeInlineText(line)}
              </p>
            );
          })}
        </div>
      </div>
    </div>
  );
}
