using System;
using System.Text;

namespace CodeCuttingTool.Core
{
    public class CodeCutter
    {
        public string ProcessCode(string code, int startLine, bool includeLineNumbers)
        {
            if (!includeLineNumbers)
            {
                return code;
            }

            var lines = code.Split(new[] { "\r\n", "\r", "\n" }, StringSplitOptions.None);
            var sb = new StringBuilder();
            int currentLine = startLine;

            // Calculate padding for line numbers
            int maxLineNum = startLine + lines.Length - 1;
            int padding = maxLineNum.ToString().Length;

            foreach (var line in lines)
            {
                sb.Append($"{currentLine.ToString().PadLeft(padding)}: {line}");
                if (line != lines[lines.Length - 1]) // Don't add newline after last line if it didn't have one? 
                {
                    // Split removes separators, so we should add them back unless it's the very last one and the original didn't have it.
                    // But usually we just append Environment.NewLine
                     sb.AppendLine();
                }
                currentLine++;
            }

            return sb.ToString();
        }
    }
}
