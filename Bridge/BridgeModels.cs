using System.Text.Json.Serialization;

namespace CodeCuttingTool.Bridge
{
    public class EditorMessage
    {
        [JsonPropertyName("type")]
        public string Type { get; set; }

        [JsonPropertyName("value")]
        public string Value { get; set; }

        [JsonPropertyName("code")]
        public string Code { get; set; }

        [JsonPropertyName("language")]
        public string Language { get; set; }

        [JsonPropertyName("startLine")]
        public int StartLine { get; set; }

        [JsonPropertyName("endLine")]
        public int EndLine { get; set; }
        
        [JsonPropertyName("requestId")]
        public string RequestId { get; set; }
        
        [JsonPropertyName("theme")]
        public string Theme { get; set; }

        [JsonPropertyName("count")]
        public int Count { get; set; }

        [JsonPropertyName("isConfirmed")]
        public bool IsConfirmed { get; set; }

        // Chunking support
        [JsonPropertyName("chunkIndex")]
        public int ChunkIndex { get; set; }

        [JsonPropertyName("totalChunks")]
        public int TotalChunks { get; set; }

        // Flag to tell JS to use the accumulated buffer
        [JsonPropertyName("useBuffer")]
        public bool UseBuffer { get; set; }
    }
}
