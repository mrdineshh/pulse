import { Bold, Heading1, Heading2, Italic, List, ListOrdered, Quote, RemoveFormatting, Strikethrough } from 'lucide-react';
import { useRef, useEffect } from 'react';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Mention from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import './rich-text-editor.css';
import { MentionSuggestion } from './MentionSuggestion';

export interface RichTextEditorProps {
  /** Initial HTML or plain text content */
  content?: string;
  /** Called with the raw HTML string on every change */
  onChange?: (html: string) => void;
  /** Called with JSON (Tiptap doc) on every change — use for storing Tiptap-native format */
  onChangeJson?: (json: object) => void;
  placeholder?: string;
  /** If true the editor is a single-line comment box (no block formatting toolbar) */
  compact?: boolean;
  /** Department-scoped member list for @mention autocomplete — updated reactively via ref */
  members?: { id: string; full_name: string }[];
}

/**
 * Tiptap-based rich text editor (plan §1.4).
 * - Bold, italic, strikethrough via keyboard shortcuts / toolbar
 * - Ordered/unordered lists, blockquote
 * - @mention autocomplete (delegates to MentionSuggestion)
 * - Placeholder text
 * - compact mode: single-line comment box without the formatting toolbar
 *
 * The members ref is kept up-to-date via useEffect so @mention always sees the
 * latest user list even if useUsers() resolves after the editor first mounts.
 */
export function RichTextEditor({ content = '', onChange, onChangeJson, placeholder = 'Write something…', compact = false, members = [] }: RichTextEditorProps) {
  // Stable ref updated every render — MentionSuggestion reads from this ref
  // so it always has the freshest members list without remounting the editor.
  const membersRef = useRef<{ id: string; full_name: string }[]>(members);
  useEffect(() => {
    membersRef.current = members;
  }, [members]);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Placeholder.configure({ placeholder }),
      Mention.configure({
        HTMLAttributes: { class: 'mention' },
        // Pass the stable ref — MentionSuggestion.items() reads membersRef.current live
        suggestion: MentionSuggestion(membersRef),
      }),
    ],
    content,
    onUpdate({ editor }) {
      onChange?.(editor.getHTML());
      onChangeJson?.(editor.getJSON());
    },
  });

  if (!editor) return null;

  return (
    <div className="rich-text-editor">
      {!compact && <Toolbar editor={editor} />}
      <EditorContent
        editor={editor}
        className={`prose dark:prose-invert prose-sm max-w-none px-4 py-3 outline-none focus:outline-none ${compact ? 'min-h-[2.5rem]' : 'min-h-[8rem]'}`}
      />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  function btn(icon: React.ReactNode, isActive: boolean, onClick: () => void, title: string) {
    return (
      <button type="button" onClick={onClick} title={title} aria-label={title} aria-pressed={isActive} className={`rte-btn ${isActive ? 'on' : ''}`}>
        {icon}
      </button>
    );
  }
  const ic = 'h-3.5 w-3.5';
  return (
    <div className="rte-bar">
      {btn(<Bold className={ic} />, editor.isActive('bold'), () => editor.chain().focus().toggleBold().run(), 'Bold (Ctrl+B)')}
      {btn(<Italic className={ic} />, editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run(), 'Italic (Ctrl+I)')}
      {btn(<Strikethrough className={ic} />, editor.isActive('strike'), () => editor.chain().focus().toggleStrike().run(), 'Strikethrough')}
      <span className="rte-sep" />
      {btn(<List className={ic} />, editor.isActive('bulletList'), () => editor.chain().focus().toggleBulletList().run(), 'Bulleted list')}
      {btn(<ListOrdered className={ic} />, editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run(), 'Numbered list')}
      {btn(<Quote className={ic} />, editor.isActive('blockquote'), () => editor.chain().focus().toggleBlockquote().run(), 'Quote')}
      <span className="rte-sep" />
      {btn(<Heading1 className={ic} />, editor.isActive('heading', { level: 1 }), () => editor.chain().focus().toggleHeading({ level: 1 }).run(), 'Big heading')}
      {btn(<Heading2 className={ic} />, editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), 'Heading')}
      <span className="ml-auto" />
      {btn(<RemoveFormatting className={ic} />, false, () => editor.chain().focus().clearNodes().unsetAllMarks().run(), 'Clear formatting')}
    </div>
  );
}
