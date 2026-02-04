using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using System.Text.Json;
using System.Text.Encodings.Web;
using CodeCuttingTool.Core;
using CodeCuttingTool.Bridge;
using Microsoft.Win32;

namespace CodeCuttingTool
{
    public partial class MainWindow : Window
    {
        private readonly FileService _fileService;
        private readonly CodeCutter _codeCutter;
        private readonly Exporter _exporter;
        private string _currentFilePath;
        private TaskCompletionSource<EditorMessage> _pendingCutRequest;
        private readonly JsonSerializerOptions _jsonOptions;

        public MainWindow()
        {
            InitializeComponent();
            _fileService = new FileService();
            _codeCutter = new CodeCutter();
            _exporter = new Exporter();
            _jsonOptions = new JsonSerializerOptions
            {
                Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
                AllowTrailingCommas = true,
                ReadCommentHandling = JsonCommentHandling.Skip,
                PropertyNameCaseInsensitive = true
            };
            InitializeWebViewAsync();
        }

        private async void InitializeWebViewAsync()
        {
            try
            {
                await EditorWebView.EnsureCoreWebView2Async();
                
                string editorPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Editor");
                EditorWebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "monaco.editor", 
                    editorPath, 
                    CoreWebView2HostResourceAccessKind.Allow);

                EditorWebView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;
                
                // Disable default context menu
                EditorWebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;

                // Debug: Handle navigation/loading errors
                EditorWebView.CoreWebView2.NavigationCompleted += (s, args) =>
                {
                    if (!args.IsSuccess)
                    {
                        MessageBox.Show($"WebView Navigation Failed: {args.WebErrorStatus}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
                    }
                };

                EditorWebView.Source = new Uri("https://monaco.editor/index.html");
            }
            catch (Exception ex)
            {
                MessageBox.Show($"WebView2 Initialization Failed: {ex.Message}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        // Buffer for reassembling chunked messages
        private string _messageBuffer = "";

        private void CoreWebView2_WebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                // Fix: Use WebMessageAsJson to handle both object and string messages correctly.
                // TryGetWebMessageAsString() throws exception if the message is a JSON object.
                var json = e.WebMessageAsJson;
                
                // If the message is a string, WebMessageAsJson returns it as a JSON string (quoted).
                // If it's an object, it returns the JSON representation.
                // Since our EditorMessage is an object structure, this should work directly for objects.
                // However, if we receive a simple string (like from a basic postMessage("test")), 
                // WebMessageAsJson will be "\"test\"".
                // Our EditorMessage deserializer expects a JSON object structure.
                
                // Debug logging
                // System.Diagnostics.Debug.WriteLine($"JS Message (JSON): {json}");

                if (string.IsNullOrWhiteSpace(json)) return;

                EditorMessage message = null;
                try 
                {
                    // Attempt to parse as standard message
                    message = JsonSerializer.Deserialize<EditorMessage>(json, _jsonOptions);
                }
                catch (JsonException)
                {
                    // Might be a chunk or just invalid
                    System.Diagnostics.Debug.WriteLine("JSON Parse Error or Partial Chunk");
                }

                if (message != null)
                {
                    // Handle chunk logic
                    if (message.Type == "chunk")
                    {
                        System.Diagnostics.Debug.WriteLine($"Received Chunk: {message.ChunkIndex}/{message.TotalChunks}");
                        if (message.ChunkIndex == 0) _messageBuffer = ""; // Reset on first chunk
                        _messageBuffer += message.Value; // Append content

                        if (message.ChunkIndex == message.TotalChunks - 1)
                        {
                            // All chunks received, reconstruct the original message
                            // The buffer contains the JSON of the original full message
                            // OR, the buffer contains just the 'code' content?
                            // Let's assume the JS sends the 'code' in chunks, but we need to wrap it back into an EditorMessage
                            // Or better: The JS sends chunks of the 'code' string. 
                            // Once complete, we artificially trigger the 'previewContent' handler with the full code.
                            
                            var fullMessage = new EditorMessage 
                            { 
                                Type = "previewContent", 
                                Code = _messageBuffer,
                                RequestId = message.RequestId 
                            };
                            
                            // Process the reassembled message
                            ProcessEditorMessage(fullMessage);
                            _messageBuffer = ""; // Clear buffer
                        }
                        return;
                    }
                    
                    // Normal message processing
                    ProcessEditorMessage(message);
                }
            }
            catch (Exception ex)
            {
                System.Diagnostics.Debug.WriteLine($"Error handling message: {ex.Message}");
            }
        }

        private void ProcessEditorMessage(EditorMessage message)
        {
            switch (message.Type)
            {
                case "ready":
                    Dispatcher.Invoke(() => { TxtSelection.Text = "Editor Ready"; });
                    break;
                case "error":
                    Dispatcher.Invoke(() => 
                    {
                        MessageBox.Show($"Web Error: {message.Value}", "JS Error", MessageBoxButton.OK, MessageBoxImage.Error);
                    });
                    break;
                case "selectionChanged":
                    Dispatcher.Invoke(() => 
                    {
                        if (message.Count > 0)
                        {
                            string status = message.IsConfirmed ? "已确认" : "选择中";
                            TxtSelection.Text = $"{status}: {message.Count} 个代码块 (预览: {message.StartLine} - {message.EndLine})";
                        }
                        else
                        {
                            TxtSelection.Text = "未选择代码";
                        }
                    });
                    break;
                case "selectionContent":
                case "previewContent":
                    if (_pendingCutRequest != null && !_pendingCutRequest.Task.IsCompleted)
                    {
                        _pendingCutRequest.SetResult(message);
                    }
                    break;
            }
        }

        private async void BtnOpenFile_Click(object sender, RoutedEventArgs e)
        {
            var dialog = new OpenFileDialog();
            dialog.Filter = "All Files|*.*|C#|*.cs|JavaScript|*.js|TypeScript|*.ts|Python|*.py|C++|*.cpp;*.h";
            
            if (dialog.ShowDialog() == true)
            {
                try
                {
                    _currentFilePath = dialog.FileName;
                    TxtFileName.Text = _currentFilePath;
                    
                    string content = _fileService.ReadFile(_currentFilePath);
                    string lang = _fileService.GetLanguageFromExtension(_currentFilePath);
                    
                    // Use chunked sending for all files to be safe, or just large ones
                    await SendCodeInChunksAsync(content, lang);
                }
                catch (Exception ex)
                {
                    MessageBox.Show($"Error opening file: {ex.Message}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
                }
            }
        }

        private async Task SendCodeInChunksAsync(string content, string language)
        {
            const int CHUNK_SIZE = 500 * 1024; // 500KB chunks
            
            if (string.IsNullOrEmpty(content) || content.Length <= CHUNK_SIZE)
            {
                // Small file, send directly
                var message = new EditorMessage
                {
                    Type = "setCode",
                    Code = content,
                    Language = language
                };
                string json = JsonSerializer.Serialize(message, _jsonOptions);
                EditorWebView.CoreWebView2.PostWebMessageAsJson(json);
                return;
            }

            // Large file, split into chunks
            int totalChunks = (int)Math.Ceiling((double)content.Length / CHUNK_SIZE);
            
            for (int i = 0; i < totalChunks; i++)
            {
                int startIndex = i * CHUNK_SIZE;
                int length = Math.Min(CHUNK_SIZE, content.Length - startIndex);
                string chunk = content.Substring(startIndex, length);

                var chunkMsg = new EditorMessage
                {
                    Type = "chunk",
                    Value = chunk, // Using Value for chunk content
                    ChunkIndex = i,
                    TotalChunks = totalChunks
                };
                
                string chunkJson = JsonSerializer.Serialize(chunkMsg, _jsonOptions);
                EditorWebView.CoreWebView2.PostWebMessageAsJson(chunkJson);
                
                // Small delay to allow UI thread to process
                await Task.Delay(10); 
            }

            // Send completion message
            var finalMsg = new EditorMessage
            {
                Type = "setCode",
                Code = "", // Content is in buffer
                Language = language,
                UseBuffer = true
            };
            string finalJson = JsonSerializer.Serialize(finalMsg, _jsonOptions);
            EditorWebView.CoreWebView2.PostWebMessageAsJson(finalJson);
        }

        private async Task<EditorMessage> GetPreviewContentAsync()
        {
            _pendingCutRequest = new TaskCompletionSource<EditorMessage>();
            
            var request = new EditorMessage { Type = "getPreviewContent" };
            string json = JsonSerializer.Serialize(request, _jsonOptions);
            
            EditorWebView.CoreWebView2.PostWebMessageAsJson(json);

            // Timeout after 5 seconds
            var completedTask = await Task.WhenAny(_pendingCutRequest.Task, Task.Delay(5000));
            if (completedTask == _pendingCutRequest.Task)
            {
                var result = await _pendingCutRequest.Task;
                System.Diagnostics.Debug.WriteLine($"GetPreviewContentAsync Received: Code Length = {result?.Code?.Length ?? 0}");
                return result;
            }
            
            System.Diagnostics.Debug.WriteLine("GetPreviewContentAsync Timed Out");
            return null; // Timeout
        }

        private async void BtnCutCopy_Click(object sender, RoutedEventArgs e)
        {
            if (string.IsNullOrEmpty(_currentFilePath)) return;

            var selection = await GetPreviewContentAsync();
            if (selection == null || string.IsNullOrEmpty(selection.Code))
            {
                MessageBox.Show("No content to copy.", "Warning", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            try
            {
                Clipboard.SetText(selection.Code);
                MessageBox.Show("已复制到剪贴板！", "Success", MessageBoxButton.OK, MessageBoxImage.Information);
            }
            catch (Exception ex)
            {
                MessageBox.Show($"Failed to copy: {ex.Message}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        private async void BtnCutExport_Click(object sender, RoutedEventArgs e)
        {
            if (string.IsNullOrEmpty(_currentFilePath)) return;

            var selection = await GetPreviewContentAsync();
            if (selection == null || string.IsNullOrEmpty(selection.Code))
            {
                MessageBox.Show("No content to export.", "Warning", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            
            // Note: StartLine/EndLine might be missing if we use getPreviewContent, 
            // but for filename generation we ideally want them.
            // Since we updated logic, JS "previewContent" response should ideally include line numbers 
            // or we track them from "selectionChanged" events.
            // But for now let's assume 0-0 or use the last received selection range.
            
            string suggestedName = _exporter.GenerateFileName(_currentFilePath, 0, 0);

            var dialog = new SaveFileDialog();
            dialog.FileName = suggestedName;
            dialog.Filter = $"Original Type|*{Path.GetExtension(_currentFilePath)}|Text File|*.txt|All Files|*.*";
            
            if (dialog.ShowDialog() == true)
            {
                try
                {
                    _exporter.SaveToFile(selection.Code, dialog.FileName);
                    MessageBox.Show("导出成功！", "Success", MessageBoxButton.OK, MessageBoxImage.Information);
                }
                catch (Exception ex)
                {
                    MessageBox.Show($"Failed to save: {ex.Message}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
                }
            }
        }

        private void ChkLineNumbers_Checked(object sender, RoutedEventArgs e)
        {
            UpdateLineNumbersSetting(true);
        }

        private void ChkLineNumbers_Unchecked(object sender, RoutedEventArgs e)
        {
             UpdateLineNumbersSetting(false);
        }

        private void UpdateLineNumbersSetting(bool enabled)
        {
            if (EditorWebView != null && EditorWebView.CoreWebView2 != null)
            {
                 var message = new { type = "toggleLineNumbers", value = enabled };
                 string json = JsonSerializer.Serialize(message, _jsonOptions);
                 EditorWebView.CoreWebView2.PostWebMessageAsJson(json);
            }
        }
    }
}
