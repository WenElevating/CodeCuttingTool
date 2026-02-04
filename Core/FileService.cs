using System;
using System.IO;
using System.Collections.Generic;

namespace CodeCuttingTool.Core
{
    public class FileService
    {
        public string ReadFile(string path)
        {
            if (!File.Exists(path))
            {
                throw new FileNotFoundException("File not found", path);
            }
            return File.ReadAllText(path);
        }

        public string GetLanguageFromExtension(string path)
        {
            string ext = Path.GetExtension(path).ToLower();
            return ext switch
            {
                ".cs" => "csharp",
                ".js" => "javascript",
                ".ts" => "typescript",
                ".html" => "html",
                ".css" => "css",
                ".json" => "json",
                ".xml" => "xml",
                ".cpp" => "cpp",
                ".h" => "cpp",
                ".c" => "c",
                ".py" => "python",
                ".java" => "java",
                ".go" => "go",
                ".sql" => "sql",
                ".md" => "markdown",
                ".txt" => "plaintext",
                ".xaml" => "xml",
                ".sh" => "shell",
                ".bat" => "bat",
                _ => "plaintext"
            };
        }
    }
}
