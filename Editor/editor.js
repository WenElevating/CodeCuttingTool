// Initialize Monaco Editor
require.config({ paths: { 'vs': 'https://monaco.editor/package/min/vs' }});

let sourceEditor;
let previewEditor;
let currentDecorations = [];
let includeLineNumbers = false;
let isEditorReady = false;
let pendingMessages = [];

// Multi-mode Selection State
let confirmedRanges = []; // Array of monaco.Range
let toggleDecorations = [];
let previewDecorations = []; // Decorations for the Preview Editor
let historyStack = [];
let historyIndex = -1;
let isUndoRedoAction = false;

// Global Error Handler
window.onerror = function(message, source, lineno, colno, error) {
    sendMessage({
        type: 'error',
        value: `JS Error: ${message} at ${lineno}:${colno}`
    });
    return false;
};

// Handle messages from C# (Global Listener)
if (window.chrome && window.chrome.webview) {
    window.chrome.webview.addEventListener('message', event => {
        const message = event.data;
        if (isEditorReady) {
            handleMessage(message);
        } else {
            pendingMessages.push(message);
        }
    });
}

require(['vs/editor/editor.main'], function () {
    try {
        // 1. Init Source Editor
        sourceEditor = monaco.editor.create(document.getElementById('source-container'), {
            value: '// Select a file to view code...',
            language: 'plaintext',
            theme: 'vs-light',
            readOnly: true, 
            automaticLayout: true,
            minimap: { enabled: true },
            scrollBeyondLastLine: false,
            fontSize: 14,
            lineNumbers: 'on',
            renderWhitespace: 'none',
        });

        // 2. Init Preview Editor
        previewEditor = monaco.editor.create(document.getElementById('preview-container'), {
            value: '',
            language: 'plaintext',
            theme: 'vs-light',
            readOnly: true,
            automaticLayout: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            fontSize: 14,
            lineNumbers: 'off',
            renderWhitespace: 'none',
        });

        // Listen for selection changes in Source
        sourceEditor.onDidChangeCursorSelection((e) => {
            try {
                // Refresh to update preview with pending selection
                refreshAllSelections();
            } catch (err) {
                console.error(err);
                sendMessage({ type: 'error', value: 'Selection Error: ' + err.message });
            }
        });

        // Listen for Mouse Down (Gutter Toggle - Instant Add/Remove)
        sourceEditor.onMouseDown((e) => {
            if (e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS) {
                const lineNumber = e.target.position.lineNumber;
                toggleLine(lineNumber);
            }
        });

        // Mark as ready and process pending messages
        isEditorReady = true;
        
        // Hide loading overlays
        const sourceLoading = document.getElementById('source-loading');
        const previewLoading = document.getElementById('preview-loading');
        if (sourceLoading) sourceLoading.classList.add('hidden');
        if (previewLoading) previewLoading.classList.add('hidden');

        sendMessage({ type: 'ready' });
        
        // Initialize history
        pushHistory();
        
        while (pendingMessages.length > 0) {
            const msg = pendingMessages.shift();
            handleMessage(msg);
        }
    } catch (err) {
        sendMessage({ type: 'error', value: 'Init Error: ' + err.message });
    }
});

// Global Buffer for Incoming Chunks (C# -> JS)
let incomingCodeBuffer = "";

function handleMessage(message) {
    try {
        switch (message.type) {
            case 'chunk':
                // Handle incoming chunk from C#
                if (message.chunkIndex === 0) {
                    incomingCodeBuffer = "";
                }
                incomingCodeBuffer += message.value;
                // Optional: Send ack or progress?
                break;

            case 'setCode':
                if (sourceEditor) {
                    // Check if we have buffered content or direct content
                    let codeToSet = message.code;
                    
                    // If message.useBuffer is true, or code is empty but buffer has content
                    if (message.useBuffer && incomingCodeBuffer.length > 0) {
                        codeToSet = incomingCodeBuffer;
                        incomingCodeBuffer = ""; // Clear after use
                    }

                    const model = monaco.editor.createModel(codeToSet, message.language);
                    sourceEditor.setModel(model);
                    monaco.editor.setModelLanguage(previewEditor.getModel(), message.language);
                    // Clear previous state
                    previewEditor.setValue('');
                    currentDecorations = sourceEditor.deltaDecorations(currentDecorations, []);
                    clearAllSelections(true); // Reset history too
                    // Initialize history with empty state
                    pushHistory();
                }
                break;
                
            case 'toggleLineNumbers':
                includeLineNumbers = message.value;
                refreshAllSelections();
                break;

            case 'getPreviewContent':
                if (previewEditor) {
                    const text = previewEditor.getValue();
                    log('Sending preview content, length: ' + text.length);
                    
                    // Check if we need to chunk (WebView2 limit is ~1MB or 2MB depending on version, safely limit to 500KB)
                    const MAX_CHUNK_SIZE = 500 * 1024;
                    
                    if (text.length > MAX_CHUNK_SIZE) {
                        const totalChunks = Math.ceil(text.length / MAX_CHUNK_SIZE);
                        for (let i = 0; i < totalChunks; i++) {
                            const chunk = text.substr(i * MAX_CHUNK_SIZE, MAX_CHUNK_SIZE);
                            sendMessage({
                                type: 'chunk',
                                value: chunk, // We overload 'value' for chunk content
                                chunkIndex: i,
                                totalChunks: totalChunks,
                                requestId: message.requestId
                            });
                        }
                    } else {
                        // Small enough, send directly
                        sendMessage({
                            type: 'previewContent',
                            code: text,
                            requestId: message.requestId
                        });
                    }
                } else {
                    log('Error: previewEditor is null');
                }
                break;

            case 'setTheme':
                monaco.editor.setTheme(message.theme);
                break;
        }
    } catch (err) {
        sendMessage({ type: 'error', value: 'HandleMessage Error: ' + err.message });
    }
}

// Confirm Add Logic
function confirmAddSelection() {
    if (!sourceEditor) return;
    
    const currentSelections = sourceEditor.getSelections();
    if (!currentSelections || currentSelections.length === 0) return;
    
    const hasNonEmpty = currentSelections.some(s => !s.isEmpty());
    if (!hasNonEmpty) return;

    let allRanges = [...confirmedRanges, ...currentSelections];
    confirmedRanges = mergeRanges(allRanges);
    
    const pos = sourceEditor.getPosition();
    sourceEditor.setPosition(pos);
    
    pushHistory();
    refreshAllSelections();
    
    // Explicitly send status update after confirmation to ensure UI reflects "Added" state
    // We send confirmed count here.
    sendMessage({
        type: 'selectionChanged',
        startLine: confirmedRanges.length > 0 ? confirmedRanges[0].startLineNumber : 0,
        endLine: confirmedRanges.length > 0 ? confirmedRanges[confirmedRanges.length-1].endLineNumber : 0,
        count: confirmedRanges.length,
        isConfirmed: true
    });
}

// Toggle Line Logic (Gutter)
function toggleLine(lineNumber) {
    // Check if line is already covered
    const lineRange = new monaco.Range(lineNumber, 1, lineNumber, sourceEditor.getModel().getLineMaxColumn(lineNumber));
    
    // If fully covered, remove it (difference)
    // If partially or not covered, add it (union)
    // Simplified toggle: If ANY confirmed range covers this line fully, remove that line from confirmed.
    // Else add the line.
    
    // This is complex with arbitrary ranges. 
    // Let's stick to: Gutter Click = "Add/Remove Line".
    // If line is NOT fully in confirmed -> Add it.
    // If line IS fully in confirmed -> Remove it.
    
    let isCovered = false;
    for (let r of confirmedRanges) {
        if (r.startLineNumber <= lineNumber && r.endLineNumber >= lineNumber) {
            // Check full coverage? Gutter implies full line.
            // If range covers line, it's covered.
            isCovered = true;
            break;
        }
    }
    
    if (isCovered) {
        // Remove logic: Subtract lineRange from confirmedRanges
        confirmedRanges = subtractRange(confirmedRanges, lineNumber);
    } else {
        // Add logic
        confirmedRanges = mergeRanges([...confirmedRanges, lineRange]);
    }
    
    pushHistory();
    refreshAllSelections();
}

function subtractRange(ranges, lineToRemove) {
    let result = [];
    for (let r of ranges) {
        // Case 1: Range is completely before or after line -> Keep
        if (r.endLineNumber < lineToRemove || r.startLineNumber > lineToRemove) {
            result.push(r);
            continue;
        }
        
        // Case 2: Range covers line
        // We might split the range into top and bottom
        
        // Top part
        if (r.startLineNumber < lineToRemove) {
            result.push(new monaco.Range(r.startLineNumber, r.startColumn, lineToRemove - 1, sourceEditor.getModel().getLineMaxColumn(lineToRemove - 1)));
        }
        
        // Bottom part
        if (r.endLineNumber > lineToRemove) {
            result.push(new monaco.Range(lineToRemove + 1, 1, r.endLineNumber, r.endColumn));
        }
        
        // If range was exactly the line, both above checks fail, range is removed.
    }
    return result;
}

function clearAllSelections(clearHistory = false) {
    confirmedRanges = [];
    
    if (sourceEditor) {
        sourceEditor.setPosition({lineNumber: 1, column: 1});
        sourceEditor.setSelection(new monaco.Range(1,1,1,1));
    }
    
    if (clearHistory) {
        historyStack = [];
        historyIndex = -1;
    }
    
    // Always push state to history (either as new step or first step)
    pushHistory();
    
    refreshAllSelections();
}

// History Management
function pushHistory() {
    if (isUndoRedoAction) return;

    // Remove future history if we diverge
    if (historyIndex < historyStack.length - 1) {
        historyStack = historyStack.slice(0, historyIndex + 1);
    }

    // Deep copy current state
    const state = {
        confirmedRanges: confirmedRanges.map(r => r.clone ? r.clone() : new monaco.Range(r.startLineNumber, r.startColumn, r.endLineNumber, r.endColumn))
    };
    
    // Only push if different from top
    if (historyStack.length > 0) {
        const top = historyStack[historyStack.length - 1];
        if (areRangesEqual(top.confirmedRanges, state.confirmedRanges)) {
            return;
        }
    }

    historyStack.push(state);
    historyIndex++;
    updateUndoRedoUI();
}

function undoSelection() {
    if (historyIndex > 0) {
        historyIndex--;
        restoreState(historyStack[historyIndex]);
    } else if (historyIndex === 0) {
        restoreState(historyStack[historyIndex]); // Or empty?
        // If we want to undo to empty, we need initial empty state in stack.
        // If historyIndex is 0, and it has content, maybe we should clear?
        // Let's just restore 0.
    }
    updateUndoRedoUI();
}

function redoSelection() {
    if (historyIndex < historyStack.length - 1) {
        historyIndex++;
        restoreState(historyStack[historyIndex]);
    }
    updateUndoRedoUI();
}

function restoreState(state) {
    if (!state) return;
    isUndoRedoAction = true;
    
    confirmedRanges = state.confirmedRanges.map(r => new monaco.Range(r.startLineNumber, r.startColumn, r.endLineNumber, r.endColumn));
    
    refreshAllSelections();
    isUndoRedoAction = false;
}

function updateUndoRedoUI() {
    const undoBtn = document.querySelector('button[onclick="undoSelection()"]');
    const redoBtn = document.querySelector('button[onclick="redoSelection()"]');
    
    if (undoBtn) undoBtn.disabled = historyIndex <= 0;
    if (redoBtn) redoBtn.disabled = historyIndex >= historyStack.length - 1;
}

function areRangesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (!monaco.Range.equalsRange(a[i], b[i])) return false;
    }
    return true;
}

function refreshAllSelections() {
    if (!sourceEditor) return;

    // 1. Get Native Selections (Pending)
    const nativeSelections = sourceEditor.getSelections();

    // 2. Merge Confirmed and Pending for Preview
    // We treat confirmedRanges as "Confirmed" and nativeSelections as "Pending".
    // We want to show the union of both in the preview.
    // If a line is in Confirmed, it is Confirmed.
    // If a line is ONLY in Pending, it is Pending (yellow background).
    
    // Merge all ranges to determine the structure of the preview
    const allRanges = mergeRanges([...confirmedRanges, ...nativeSelections]);
    
    // 3. Update Preview with Decoration Logic
    updatePreviewWithDecorations(allRanges, confirmedRanges);

    // 4. Update Source Decorations
    // Confirmed ranges get Green highlight
    updateToggleDecorations();
    
    // 5. Send Status
    sendMessage({
        type: 'selectionChanged',
        startLine: allRanges.length > 0 ? allRanges[0].startLineNumber : 0,
        endLine: allRanges.length > 0 ? allRanges[allRanges.length-1].endLineNumber : 0,
        count: allRanges.length
    });
}

function updatePreviewWithDecorations(mergedRanges, confirmedRanges) {
    if (!sourceEditor || !previewEditor || !mergedRanges) return;
    
    // Sort
    const sortedRanges = [...mergedRanges].sort((a, b) => a.startLineNumber - b.startLineNumber);

    if (sortedRanges.length === 0 || sortedRanges.every(s => s.isEmpty())) {
        previewEditor.setValue('');
        previewDecorations = previewEditor.deltaDecorations(previewDecorations, []);
        return;
    }

    const model = sourceEditor.getModel();
    let combinedContent = [];
    let newPreviewDecorations = [];
    let currentPreviewLine = 1;

    // Process each range
    sortedRanges.forEach((range, i) => {
        if (range.isEmpty()) return;
        
        if (i > 0) {
             combinedContent.push(''); 
             currentPreviewLine++; // Empty line separator
        }

        const code = model.getValueInRange(range);
        const startLine = range.startLineNumber;
        const endLine = range.endLineNumber;

        // Split code into lines to track line-by-line status
        const lines = code.split(/\r\n|\r|\n/);
        
        // Prepare content lines
        if (!includeLineNumbers) {
            combinedContent.push(code);
        } else {
             const globalMaxLine = model.getLineCount();
             const padding = globalMaxLine.toString().length;
             const numberedLines = lines.map((line, index) => {
                 const currentLineNum = startLine + index;
                 const prefix = currentLineNum.toString().padStart(padding, ' ');
                 return `${prefix}: ${line}`;
             });
             combinedContent.push(numberedLines.join('\n'));
        }

        // Calculate decorations for this block
        lines.forEach((_, index) => {
            const sourceLineNum = startLine + index;
            // Check if this source line is confirmed
            const isConfirmed = isLineConfirmed(sourceLineNum, confirmedRanges);
            
            if (!isConfirmed) {
                // It is Pending -> Add decoration to Preview Editor
                newPreviewDecorations.push({
                    range: new monaco.Range(currentPreviewLine + index, 1, currentPreviewLine + index, 1),
                    options: {
                        isWholeLine: true,
                        className: 'preview-pending-content'
                    }
                });
            }
        });
        
        currentPreviewLine += lines.length;
    });

    const finalText = combinedContent.join('\n');
    previewEditor.setValue(finalText);
    
    // Apply decorations to Preview Editor
    previewDecorations = previewEditor.deltaDecorations(previewDecorations, newPreviewDecorations);

    // Language setting
    if (!includeLineNumbers) {
        const langId = model.getLanguageId();
        monaco.editor.setModelLanguage(previewEditor.getModel(), langId);
    } else {
        monaco.editor.setModelLanguage(previewEditor.getModel(), 'plaintext');
    }
}

function isLineConfirmed(lineNum, confirmedRanges) {
    for (const range of confirmedRanges) {
        if (lineNum >= range.startLineNumber && lineNum <= range.endLineNumber) {
            return true;
        }
    }
    return false;
}

// Merging Algorithm
function mergeRanges(ranges) {
    if (!ranges || ranges.length === 0) return [];

    // Filter empty
    const valid = ranges.filter(r => !monaco.Range.isEmpty(r) && r.startLineNumber > 0);
    if (valid.length === 0) return [];

    // Sort by start line, then start col
    valid.sort((a, b) => {
        if (a.startLineNumber !== b.startLineNumber) return a.startLineNumber - b.startLineNumber;
        return a.startColumn - b.startColumn;
    });

    const merged = [];
    let current = valid[0];

    for (let i = 1; i < valid.length; i++) {
        const next = valid[i];
        
        // Check overlap or adjacency
        // Standard Range intersection check
        if (monaco.Range.areIntersectingOrTouching(current, next)) {
            current = monaco.Range.plusRange(current, next);
        } else {
            // Also merge if adjacent lines? 
            // If current ends at line 10, next starts at line 11.
            // Visually they are one block.
            if (current.endLineNumber + 1 >= next.startLineNumber) {
                 // But wait, if they are separate ranges in text, do we merge them into one big range?
                 // If I select line 1 and line 2. Range 1: 1,1-1,max. Range 2: 2,1-2,max.
                 // Union is 1,1-2,max.
                 // So yes, merge adjacent lines.
                 // But check column gap? If I select "int a" on line 1, and "int b" on line 2.
                 // Merging them creates a box from line 1 start to line 2 end?
                 // That includes everything in between.
                 // Code cutting usually assumes line blocks or exact ranges.
                 // If I have partial selection on line 1 and partial on line 2, merging them implies selecting the newline between them.
                 // Yes, merge.
                 current = new monaco.Range(current.startLineNumber, current.startColumn, next.endLineNumber, next.endColumn);
            } else {
                merged.push(current);
                current = next;
            }
        }
    }
    merged.push(current);
    return merged;
}

function updateToggleDecorations() {
    if (!sourceEditor) return;
    
    const newDecorations = confirmedRanges.map(r => ({
        range: r,
        options: {
            isWholeLine: false, // Use exact range highlight
            className: 'line-toggle-selected'
        }
    }));
    
    toggleDecorations = sourceEditor.deltaDecorations(toggleDecorations, newDecorations);
}

function updatePreview(selections) {
    if (!sourceEditor || !previewEditor || !selections) return;
    
    // Sort selections by start line to ensure logical order
    // Clone array to avoid mutating original
    const sortedSelections = [...selections].sort((a, b) => a.startLineNumber - b.startLineNumber);

    // If no selection or all empty
    const hasSelection = sortedSelections.some(s => !s.isEmpty());
    if (!hasSelection) {
        previewEditor.setValue('');
        return;
    }

    const model = sourceEditor.getModel();
    let combinedContent = [];

    // Process each selection
    sortedSelections.forEach((selection, i) => {
        if (selection.isEmpty()) return;
        
        // Add separator if not the first block and blocks are not adjacent?
        // Actually, user wants to "skip part", so standard concatenation is fine.
        // But maybe a visual separator like "... [Lines skipped] ..." or just newline is better.
        // For simple code cutting, just newline is usually expected.
        if (i > 0) {
             combinedContent.push(''); // Add an empty line between disjoint blocks
        }

        const code = model.getValueInRange(selection);
        const startLine = selection.startLineNumber;
        const endLine = selection.endLineNumber;

        if (!includeLineNumbers) {
            combinedContent.push(code);
        } else {
            const lines = code.split(/\r\n|\r|\n/);
            const maxLineNum = endLine; // Rough alignment padding
            // For padding, we should consider the MAX line number of the whole file or just this block.
            // Using global max line number is safer for alignment across blocks.
            const globalMaxLine = model.getLineCount();
            const padding = globalMaxLine.toString().length;
            
            const numberedLines = lines.map((line, index) => {
                const currentLineNum = startLine + index;
                const prefix = currentLineNum.toString().padStart(padding, ' ');
                return `${prefix}: ${line}`;
            });
            combinedContent.push(numberedLines.join('\n'));
        }
    });

    const finalText = combinedContent.join('\n');
    previewEditor.setValue(finalText);

    // Language setting
    if (!includeLineNumbers) {
        const langId = model.getLanguageId();
        monaco.editor.setModelLanguage(previewEditor.getModel(), langId);
    } else {
        monaco.editor.setModelLanguage(previewEditor.getModel(), 'plaintext');
    }
}

function updateDecorations(selections) {
    if (!sourceEditor || !selections) return;

    const newDecorations = selections.map(selection => ({
        range: selection,
        options: {
            isWholeLine: false, // Highlighting exact chars is usually better for multi-select, or true for lines
            // Let's use isWholeLine: true if we want to mimic "line selection" visual, 
            // but if user selects partial line, false is better.
            // User requirement: "select code fragments", implies partial.
            // But code cutting usually works line-based or exact.
            // Given "CodeCutting", lines are common, but let's stick to exact selection for precision.
            // However, the user mentioned "mask", usually implies a block.
            // Let's stick to isWholeLine: false for exact, but add className for background.
            // Wait, previous code used isWholeLine: true.
            // If we use isWholeLine: true, it looks cleaner for full lines.
            // Let's use isWholeLine: false to be accurate to what is copied.
            className: 'mySelectionHighlight'
        }
    }));

    currentDecorations = sourceEditor.deltaDecorations(currentDecorations, newDecorations);
}

function sendMessage(data) {
    if (window.chrome && window.chrome.webview) {
        window.chrome.webview.postMessage(data);
    }
}
