# File Formats and Import

Moxt uses three core file formats. This isn't preference — it's an architectural decision. AI reads and writes these formats most efficiently, with lower token consumption and higher accuracy.

***

## Three Core Formats

**Markdown (.md) — The format for documents**

Best for: articles, reports, meeting notes, product docs, strategy memos — any text-based content.

Markdown is plain text that AI can read and write directly, with no rich-text parsing overhead. Every document you create in Moxt defaults to Markdown.

**CSV (.csv) — The format for structured data**

Best for: user data, business metrics, tabular information — any structured dataset.

AI can run statistical analysis on CSV directly, write code to process it, and generate visualizations — more straightforward than Excel.

**HTML (.html) — The format for rich presentations**

Best for: interactive dashboards, visual reports, slide decks — anything that needs visual presentation.

HTML files in Moxt are fully interactive and can include charts, filters, and dynamic data. momo can generate these files, and you view them right inside the Workspace.

***

## Format Conversion on Import

Files from other sources are automatically converted:

| Source Format | Converts To | Notes |
|---|---|---|
| Word (.docx) | Markdown | Formatting largely preserved; complex tables may need manual adjustment |
| PDF | Markdown | Text content extracted; images saved separately |
| Google Docs | Markdown | Via Google Drive integration |
| Notion pages | Markdown | Via Notion export zip |
| Notion Database | CSV | Fields and data preserved; views are not |
| Excel (.xlsx) | CSV | Data preserved; formatting and formulas are not |

***

## Unsupported Formats

- Images (.png, .jpg, etc.): Not supported as standalone files; can only be embedded within documents
- Audio/video: Can only be stored as attachments within documents
- Binary files (.exe, .dll, etc.): Cannot be uploaded

***

## File Size Limits

- Single file: 50MB max
- Bulk upload: Up to 100 files per batch
- Images: Recommended under 5MB for fast loading

***

## File Naming Tips

Moxt's AI reads file names to understand content. Recommendations:

- Use clear, descriptive names — avoid "Document 1" or "Copy of" style names
- Use status prefixes to indicate document stage: `[WIP]` (work in progress), `[Archived]` (deprecated)
- When including dates in file names, use `YYYY-MM-DD` format for clean sorting
