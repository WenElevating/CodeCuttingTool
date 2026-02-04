using System;
using System.IO;

namespace CodeCuttingTool.Core
{
    public class Exporter
    {
        public string GenerateFileName(string originalPath, int startLine, int endLine)
        {
            if (string.IsNullOrEmpty(originalPath))
            {
                return $"CodeSnippet_L{startLine}-L{endLine}.txt";
            }

            string dir = Path.GetDirectoryName(originalPath);
            string name = Path.GetFileNameWithoutExtension(originalPath);
            string ext = Path.GetExtension(originalPath);

            return $"{name}_L{startLine}-L{endLine}{ext}";
        }

        public void SaveToFile(string content, string path)
        {
            File.WriteAllText(path, content);
        }
    }
}
