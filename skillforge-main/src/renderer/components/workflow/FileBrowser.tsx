import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { X, Search, ChevronUp, ChevronDown } from 'lucide-react';

interface FileBrowserProps {
  filePath: string;
  onClose: () => void;
}

// --- Syntax highlighting helpers ---

function getExtension(filePath: string): string {
  const parts = filePath.split('.');
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
}

const PY_KEYWORDS = new Set([
  'def', 'class', 'import', 'from', 'if', 'elif', 'else', 'return', 'yield',
  'for', 'while', 'try', 'except', 'finally', 'with', 'as', 'raise', 'pass',
  'break', 'continue', 'and', 'or', 'not', 'in', 'is', 'None', 'True', 'False',
  'lambda', 'global', 'nonlocal', 'del', 'assert', 'async', 'await',
]);

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP',
  'ALTER', 'TABLE', 'INDEX', 'VIEW', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER',
  'ON', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'AS', 'ORDER', 'BY', 'GROUP',
  'HAVING', 'LIMIT', 'OFFSET', 'UNION', 'ALL', 'DISTINCT', 'SET', 'VALUES',
  'INTO', 'BETWEEN', 'LIKE', 'EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'WITH', 'RECURSIVE', 'TEMPORARY', 'IF', 'REPLACE', 'SCHEMA', 'DATABASE',
  'USING', 'CATALOG', 'VOLUME', 'FUNCTION', 'RETURNS', 'COMMENT', 'LOCATION',
  'TBLPROPERTIES', 'PARTITIONED', 'CLUSTER', 'STREAMING', 'LIVE',
]);

function highlightYaml(line: string): React.ReactNode {
  if (line.trimStart().startsWith('#')) {
    return <span style={{ color: 'var(--text-muted)' }}>{line}</span>;
  }
  const colonIdx = line.indexOf(':');
  if (colonIdx > 0 && !line.trimStart().startsWith('-')) {
    const key = line.slice(0, colonIdx + 1);
    const value = line.slice(colonIdx + 1);
    return <><span style={{ color: 'var(--accent)' }}>{key}</span>{value}</>;
  }
  return line;
}

function highlightPython(line: string): React.ReactNode {
  if (line.trimStart().startsWith('#')) {
    return <span style={{ color: 'var(--text-muted)' }}>{line}</span>;
  }
  // Match strings, keywords, and rest
  const parts: React.ReactNode[] = [];
  let remaining = line;
  let key = 0;
  while (remaining.length > 0) {
    // Check for string literals (single or double quote, including triple-quotes)
    const strMatch = remaining.match(/^("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/);
    if (strMatch) {
      parts.push(<span key={key++} style={{ color: 'var(--success)' }}>{strMatch[0]}</span>);
      remaining = remaining.slice(strMatch[0].length);
      continue;
    }
    // Check for keywords
    const kwMatch = remaining.match(/^([a-zA-Z_]\w*)/);
    if (kwMatch) {
      if (PY_KEYWORDS.has(kwMatch[1])) {
        parts.push(<span key={key++} style={{ color: 'var(--accent)' }}>{kwMatch[1]}</span>);
      } else {
        parts.push(<span key={key++}>{kwMatch[1]}</span>);
      }
      remaining = remaining.slice(kwMatch[1].length);
      continue;
    }
    // Inline comment
    if (remaining.startsWith('#')) {
      parts.push(<span key={key++} style={{ color: 'var(--text-muted)' }}>{remaining}</span>);
      break;
    }
    parts.push(<span key={key++}>{remaining[0]}</span>);
    remaining = remaining.slice(1);
  }
  return <>{parts}</>;
}

function highlightSql(line: string): React.ReactNode {
  if (line.trimStart().startsWith('--')) {
    return <span style={{ color: 'var(--text-muted)' }}>{line}</span>;
  }
  const parts: React.ReactNode[] = [];
  let remaining = line;
  let key = 0;
  while (remaining.length > 0) {
    const strMatch = remaining.match(/^('(?:[^'\\]|\\.)*')/);
    if (strMatch) {
      parts.push(<span key={key++} style={{ color: 'var(--success)' }}>{strMatch[0]}</span>);
      remaining = remaining.slice(strMatch[0].length);
      continue;
    }
    const wordMatch = remaining.match(/^([a-zA-Z_]\w*)/);
    if (wordMatch) {
      if (SQL_KEYWORDS.has(wordMatch[1].toUpperCase())) {
        parts.push(<span key={key++} style={{ color: 'var(--accent)' }}>{wordMatch[1]}</span>);
      } else {
        parts.push(<span key={key++}>{wordMatch[1]}</span>);
      }
      remaining = remaining.slice(wordMatch[1].length);
      continue;
    }
    if (remaining.startsWith('--')) {
      parts.push(<span key={key++} style={{ color: 'var(--text-muted)' }}>{remaining}</span>);
      break;
    }
    parts.push(<span key={key++}>{remaining[0]}</span>);
    remaining = remaining.slice(1);
  }
  return <>{parts}</>;
}

function highlightJson(line: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let remaining = line;
  let key = 0;
  while (remaining.length > 0) {
    // JSON key: "key":
    const keyMatch = remaining.match(/^("(?:[^"\\]|\\.)*")\s*:/);
    if (keyMatch) {
      parts.push(<span key={key++} style={{ color: 'var(--accent)' }}>{keyMatch[1]}</span>);
      remaining = remaining.slice(keyMatch[1].length);
      continue;
    }
    // JSON string value
    const strMatch = remaining.match(/^("(?:[^"\\]|\\.)*")/);
    if (strMatch) {
      parts.push(<span key={key++} style={{ color: 'var(--success)' }}>{strMatch[0]}</span>);
      remaining = remaining.slice(strMatch[0].length);
      continue;
    }
    // Numbers
    const numMatch = remaining.match(/^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
    if (numMatch) {
      parts.push(<span key={key++} style={{ color: 'var(--warning)' }}>{numMatch[0]}</span>);
      remaining = remaining.slice(numMatch[0].length);
      continue;
    }
    parts.push(<span key={key++}>{remaining[0]}</span>);
    remaining = remaining.slice(1);
  }
  return <>{parts}</>;
}

function highlightLine(line: string, ext: string): React.ReactNode {
  switch (ext) {
    case 'yaml':
    case 'yml':
      return highlightYaml(line);
    case 'py':
      return highlightPython(line);
    case 'sql':
      return highlightSql(line);
    case 'json':
      return highlightJson(line);
    default:
      return line;
  }
}

// --- Search match highlighting ---

function highlightSearchMatches(
  node: React.ReactNode,
  query: string,
  isCurrentMatch: boolean,
): React.ReactNode {
  if (!query) return node;

  // For string nodes, split on query and highlight
  if (typeof node === 'string') {
    return splitAndHighlight(node, query, isCurrentMatch);
  }

  // For React elements, recurse into children
  if (React.isValidElement(node)) {
    const element = node as React.ReactElement<any>;
    const children = element.props.children;
    if (children != null) {
      const newChildren = React.Children.map(children, (child) =>
        highlightSearchMatches(child, query, isCurrentMatch),
      );
      return React.cloneElement(element, {}, newChildren);
    }
    return node;
  }

  // For fragments / arrays
  if (Array.isArray(node)) {
    return node.map((child, i) => (
      <React.Fragment key={i}>{highlightSearchMatches(child, query, isCurrentMatch)}</React.Fragment>
    ));
  }

  return node;
}

function splitAndHighlight(text: string, query: string, isCurrentMatch: boolean): React.ReactNode {
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let idx = lowerText.indexOf(lowerQuery);
  let key = 0;

  while (idx !== -1) {
    if (idx > lastIndex) {
      parts.push(<span key={key++}>{text.slice(lastIndex, idx)}</span>);
    }
    parts.push(
      <mark
        key={key++}
        style={{
          background: isCurrentMatch ? 'var(--accent)' : 'rgba(255, 200, 0, 0.4)',
          color: isCurrentMatch ? '#000' : 'inherit',
          borderRadius: 2,
          padding: '0 1px',
        }}
      >
        {text.slice(idx, idx + query.length)}
      </mark>,
    );
    lastIndex = idx + query.length;
    idx = lowerText.indexOf(lowerQuery, lastIndex);
  }

  if (lastIndex < text.length) {
    parts.push(<span key={key++}>{text.slice(lastIndex)}</span>);
  }

  return <>{parts}</>;
}

// --- Main Component ---

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const FileBrowser: React.FC<FileBrowserProps> = ({ filePath, onClose }) => {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileSize, setFileSize] = useState(0);
  const [modified, setModified] = useState(0);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const searchInputRef = useRef<HTMLInputElement>(null);

  const fileName = filePath.split('/').pop() || filePath;
  const ext = getExtension(filePath);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      window.fileAPI.readFile(filePath),
      window.fileAPI.fileStat(filePath),
    ]).then(([readResult, statResult]) => {
      if (cancelled) return;
      if (readResult.error) {
        setError(readResult.error);
      } else {
        setContent(readResult.content);
      }
      if (!statResult.error) {
        setFileSize(statResult.size);
        setModified(statResult.modified);
      }
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [filePath]);

  const lines = useMemo(() => (content ?? '').split('\n'), [content]);

  // Compute which lines match the search
  const matchingLines = useMemo(() => {
    if (!searchQuery) return [];
    const lowerQuery = searchQuery.toLowerCase();
    const result: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(lowerQuery)) {
        result.push(i);
      }
    }
    return result;
  }, [lines, searchQuery]);

  // Total match count (across all lines)
  const totalMatches = useMemo(() => {
    if (!searchQuery) return 0;
    const lowerQuery = searchQuery.toLowerCase();
    let count = 0;
    for (const line of lines) {
      const lowerLine = line.toLowerCase();
      let idx = lowerLine.indexOf(lowerQuery);
      while (idx !== -1) {
        count++;
        idx = lowerLine.indexOf(lowerQuery, idx + lowerQuery.length);
      }
    }
    return count;
  }, [lines, searchQuery]);

  // Reset match index when query changes
  useEffect(() => {
    setCurrentMatchIndex(0);
  }, [searchQuery]);

  // Scroll to current matching line
  useEffect(() => {
    if (matchingLines.length > 0 && currentMatchIndex < matchingLines.length) {
      const lineIdx = matchingLines[currentMatchIndex];
      const el = lineRefs.current.get(lineIdx);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }, [currentMatchIndex, matchingLines]);

  const navigateMatch = useCallback((direction: 'up' | 'down') => {
    if (matchingLines.length === 0) return;
    setCurrentMatchIndex((prev) => {
      if (direction === 'down') return (prev + 1) % matchingLines.length;
      return (prev - 1 + matchingLines.length) % matchingLines.length;
    });
  }, [matchingLines.length]);

  // Keyboard shortcut
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const lineNumberWidth = lines.length.toString().length;

  return (
    <div style={modalStyles.overlay} onClick={onClose}>
      <div style={modalStyles.panel} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={modalStyles.header}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={modalStyles.fileName}>{fileName}</div>
            <div style={modalStyles.filePath}>{filePath}</div>
            <div style={modalStyles.fileMeta}>
              {fileSize > 0 && <span>{formatFileSize(fileSize)}</span>}
              {modified > 0 && (
                <span>Modified {new Date(modified).toLocaleDateString()} {new Date(modified).toLocaleTimeString()}</span>
              )}
              <span>{lines.length} lines</span>
            </div>
          </div>
          <button style={modalStyles.closeBtn} onClick={onClose} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* Search bar */}
        <div style={modalStyles.searchBar}>
          <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') navigateMatch(e.shiftKey ? 'up' : 'down');
            }}
            style={modalStyles.searchInput}
          />
          {searchQuery && (
            <>
              <span style={modalStyles.matchCount}>
                {matchingLines.length > 0
                  ? `${currentMatchIndex + 1} of ${totalMatches} matches`
                  : 'No matches'}
              </span>
              <button
                style={modalStyles.navBtn}
                onClick={() => navigateMatch('up')}
                title="Previous match"
              >
                <ChevronUp size={14} />
              </button>
              <button
                style={modalStyles.navBtn}
                onClick={() => navigateMatch('down')}
                title="Next match"
              >
                <ChevronDown size={14} />
              </button>
            </>
          )}
        </div>

        {/* Content */}
        <div style={modalStyles.content}>
          {loading && (
            <div style={modalStyles.statusMessage}>Loading file...</div>
          )}
          {error && (
            <div style={{ ...modalStyles.statusMessage, color: 'var(--error)' }}>
              Error: {error}
            </div>
          )}
          {!loading && !error && content !== null && (
            <div style={modalStyles.codeContainer}>
              {lines.map((line, i) => {
                const isCurrentMatchLine = matchingLines.length > 0 && matchingLines[currentMatchIndex] === i;
                const highlighted = highlightLine(line, ext);
                const withSearch = searchQuery
                  ? highlightSearchMatches(highlighted, searchQuery, isCurrentMatchLine)
                  : highlighted;

                return (
                  <div
                    key={i}
                    ref={(el) => {
                      if (el) lineRefs.current.set(i, el);
                      else lineRefs.current.delete(i);
                    }}
                    style={{
                      display: 'flex',
                      minHeight: 20,
                      background: isCurrentMatchLine ? 'rgba(255, 200, 0, 0.08)' : undefined,
                    }}
                  >
                    <span style={{
                      ...modalStyles.lineNumber,
                      minWidth: lineNumberWidth * 8 + 16,
                    }}>
                      {i + 1}
                    </span>
                    <span style={modalStyles.lineContent}>
                      {withSearch || ' '}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const modalStyles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: 'rgba(0, 0, 0, 0.6)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  panel: {
    width: '80%',
    height: '80%',
    maxWidth: 1200,
    maxHeight: 900,
    background: 'var(--bg-l0)',
    borderRadius: 8,
    border: '1px solid var(--border)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    boxShadow: '0 20px 60px rgba(0, 0, 0, 0.5)',
  },
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
    padding: '14px 16px 10px',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-l1)',
  },
  fileName: {
    fontSize: 14,
    fontWeight: 700,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  filePath: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    marginTop: 2,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
  },
  fileMeta: {
    display: 'flex',
    gap: 12,
    fontSize: 10,
    color: 'var(--text-muted)',
    marginTop: 6,
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    padding: 4,
    borderRadius: 4,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  searchBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 16px',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-l1)',
  },
  searchInput: {
    flex: 1,
    background: 'var(--bg-l2)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '4px 8px',
    fontSize: 12,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    outline: 'none',
  },
  matchCount: {
    fontSize: 11,
    color: 'var(--text-muted)',
    whiteSpace: 'nowrap' as const,
    flexShrink: 0,
  },
  navBtn: {
    background: 'none',
    border: '1px solid var(--border)',
    borderRadius: 4,
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    padding: 2,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    overflow: 'auto',
    background: 'var(--bg-l0)',
  },
  codeContainer: {
    padding: '8px 0',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    fontSize: 12,
    lineHeight: '20px',
    color: 'var(--text-secondary)',
  },
  lineNumber: {
    display: 'inline-block',
    textAlign: 'right' as const,
    paddingRight: 12,
    paddingLeft: 4,
    color: 'var(--text-muted)',
    userSelect: 'none' as const,
    flexShrink: 0,
    fontSize: 11,
    opacity: 0.6,
  },
  lineContent: {
    flex: 1,
    whiteSpace: 'pre' as const,
    paddingRight: 16,
  },
  statusMessage: {
    padding: 32,
    textAlign: 'center' as const,
    fontSize: 13,
    color: 'var(--text-muted)',
  },
};

export default FileBrowser;
