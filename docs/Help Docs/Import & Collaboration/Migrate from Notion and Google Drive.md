# Migrate from Notion or Google Drive

## From Notion

### Option 1: Export Individual Pages

Best for migrating selected content.

1. Open the Notion page you want to export
2. Click the **···** menu (top right) → "Export"
3. Select **Markdown & CSV** as the format (AI reads Markdown most efficiently — don't pick HTML)
4. Toggle on "Include subpages" if needed
5. Click Export and download the zip file

> Databases export as CSV files; Callout blocks are preserved in HTML format (no Markdown equivalent).

### Option 2: Export Your Entire Workspace

Best for a full migration — everything in one go.

**Permission required**: You must be a Workspace **Owner** to perform a full export.

1. Open Notion → "Settings" → "General"
2. Find "Export all workspace content" and click export
3. Notion will email you a download link (valid for 7 days)

> Export processing can take up to 30 hours depending on your workspace size.

***

## From Google Drive

### Option 1: Download Selected Files

Best for migrating selected content. All file types supported.

1. Click to select a file; hold `Ctrl` (`⌘` on Mac) to multi-select, or drag to select a batch
2. Right-click → "Download" to get a bundled download

> Google Docs / Sheets / Slides auto-convert on download (Docs → `.docx`, Sheets → `.xlsx`, Slides → `.pptx`).

### Option 2: Export Your Entire Google Drive

Best for a full migration via Google Takeout.

1. Go to [takeout.google.com](https://takeout.google.com)
2. Deselect all, then check only "Drive"
3. Choose your export format and frequency, then click "Create export"
4. Google will email you a download link (processing time ranges from minutes to hours)

***

## Import into Moxt

Two entry points — pick either:

* **Option A**: Click the **+** next to Team Space or Personal Space in the sidebar
* **Option B**: Click the **···** menu next to any folder

Select "Import," then drag and drop your exported files into the upload window.

***

## FAQ

**Will Notion Database views (Kanban, calendar) be preserved?**

No. Databases export as CSV — all data and fields are intact, but view layouts aren't preserved. Once imported into Moxt, you can ask momo to regenerate them as interactive HTML visualizations.

**Can AI read the imported content right away?**

Yes. Once the import completes, momo can access all those documents. Try asking: "We had a document about [topic] — can you find it and summarize the key points?"
