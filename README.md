# Request Proxy Server

A Node.js proxy server that intercepts HTTP requests, logs headers and body content, then forwards them to a specified base URL while maintaining the original request path.

## Features

- ✅ Intercepts all HTTP requests
- ✅ Logs request headers and body before forwarding
- ✅ **Logs complete response details including body content**
- ✅ **Handles compressed responses (gzip, deflate, brotli)**
- ✅ **Supports multiple content types (JSON, text, binary)**
- ✅ **Full Server-Sent Events (SSE) support with real-time logging**
- ✅ **Comprehensive file logging for all requests and responses**
- ✅ **Automatic log file management and cleanup**
- ✅ **JSON and human-readable log formats**
- ✅ **Ensures responses reach the original caller**
- ✅ Forwards requests to specified base URL with same path
- ✅ Handles all HTTP methods (GET, POST, PUT, DELETE, etc.)
- ✅ Supports JSON and URL-encoded bodies
- ✅ CORS enabled
- ✅ Enhanced error handling with detailed logging
- ✅ Health check endpoint
- ✅ WebSocket support

## Installation

1. Install dependencies:
```bash
npm install
```

## Usage

### Basic Usage

```bash
# Start proxy server forwarding to http://localhost:8080
npm start

# Or specify target URL and port
npm start -- http://example.com 3000
```

### Command Line Arguments

```bash
node proxy-server.js [TARGET_URL] [PORT] [OPTIONS]
```

- `TARGET_URL`: The base URL to forward requests to (default: `http://localhost:8080`)
- `PORT`: Port for the proxy server (default: `3000`)
- `OPTIONS`: Additional configuration options:
  - `--no-file-logging`: Disable file logging (default: enabled)
  - `--log-dir [DIRECTORY]`: Custom log directory (default: `./logs`)
  - `--max-logs [NUMBER]`: Maximum log files to keep (default: 1000)

### Examples

```bash
# Forward to local API server (default file logging)
node proxy-server.js http://localhost:8080 3000

# Forward to external API with custom log directory
node proxy-server.js https://api.example.com 3000 --log-dir ./api-logs

# Forward with limited log files
node proxy-server.js http://localhost:5000 8080 --max-logs 500

# Disable file logging (console only)
node proxy-server.js http://localhost:8080 3000 --no-file-logging

# Custom configuration with all options
node proxy-server.js https://api.example.com 3000 --log-dir ./custom-logs --max-logs 2000
```

### Programmatic Usage

```javascript
const ProxyServer = require('./proxy-server');

// Basic usage
const proxy = new ProxyServer('http://localhost:8080', 3000);
proxy.start();

// With custom file logging options
const proxyWithOptions = new ProxyServer('http://localhost:8080', 3000, {
  enableFileLogging: true,
  logDirectory: './custom-logs',
  maxLogFiles: 500,
  compressLogs: false
});
proxyWithOptions.start();

// Disable file logging
const proxyConsoleOnly = new ProxyServer('http://localhost:8080', 3000, {
  enableFileLogging: false
});
proxyConsoleOnly.start();
```

## API Endpoints

### Health Check
- **GET** `/health` - Returns server status and target URL

### Proxy Routes
- **ALL** `/*` - All other requests are proxied to the target URL

## Request & Response Logging

The proxy logs comprehensive information for each request and response:

### Request Logging
```
=== INCOMING REQUEST ===
Method: POST
Original URL: /api/users
Target URL: http://localhost:8080/api/users

--- HEADERS ---
{
  "host": "localhost:3000",
  "user-agent": "curl/7.68.0",
  "content-type": "application/json",
  "content-length": "45"
}

--- BODY ---
{
  "name": "John Doe",
  "email": "john@example.com"
}
======================
```

### Response Logging
```
=== RESPONSE FROM TARGET ===
Status: 201 Created
HTTP Version: 1.1
--- RESPONSE HEADERS ---
{
  "content-type": "application/json",
  "content-length": "120",
  "content-encoding": "gzip"
}

--- RESPONSE BODY ---
{
  "id": 123,
  "name": "John Doe",
  "email": "john@example.com",
  "created": "2023-12-01T10:30:00Z"
}

=== RESPONSE COMPLETED ===
```

### Content Type Support

The proxy intelligently handles different response types:

- **JSON Responses**: Pretty-formatted JSON output
- **Text Responses**: Raw text content with proper encoding
- **Binary Data**: Shows size and content-type information
- **Compressed Content**: Automatically decompresses gzip, deflate, and brotli
- **Server-Sent Events (SSE)**: Real-time event logging with parsed SSE fields

#### Server-Sent Events (SSE) Support

The proxy provides special handling for SSE responses (`Content-Type: text/event-stream`):

- **Real-time logging**: Events are logged as they arrive, no buffering
- **SSE field parsing**: Logs event types, IDs, retry intervals, and data
- **Event counting**: Tracks total number of events and bytes transferred
- **Stream preservation**: Forwards SSE events to client in real-time

##### SSE Logging Example:
```
--- STREAMING RESPONSE DETECTED (SSE) ---
Streaming data will be logged as it arrives...

🔵 SSE Event #1: {"temperature": 23.5, "timestamp": "2023-12-01T10:30:00Z"}
🏷️  SSE Event Type: temperature-update
🆔 SSE Event ID: temp-001
--- End of SSE Event ---

🔵 SSE Event #2: {"humidity": 65.2, "timestamp": "2023-12-01T10:30:05Z"}
🏷️  SSE Event Type: humidity-update
🆔 SSE Event ID: humid-001
--- End of SSE Event ---

=== STREAM COMPLETED ===
Total events: 2
Total bytes: 234
========================
```

## File Logging

The proxy automatically saves detailed logs for every request, response, and error to files for later analysis and debugging.

### Log Directory Structure

```
logs/
├── requests/           # Request logs (JSON and .log files)
├── responses/          # Response logs (JSON and .log files)
├── errors/             # Error logs (JSON and .log files)
└── [request-id]_stream.log  # Streaming logs for SSE/chunked responses
```

### Log File Formats

#### Request Files
For each request, two files are created:

1. **`[request-id]_request.json`** - Machine-readable JSON format
2. **`[request-id]_request.log`** - Human-readable text format

#### Response Files
For each response, multiple files may be created:

1. **`[request-id]_response.json`** - Response data in JSON format
2. **`[request-id]_response.log`** - Human-readable response log
3. **`[request-id]_response_stream.log`** - Real-time streaming data (SSE/chunked)
4. **`[request-id]_response_summary.json`** - Stream summary and statistics

#### Error Files
For errors that occur:

1. **`[request-id]_error.json`** - Detailed error information with context
2. **`[request-id]_error.log`** - Human-readable error report

### Request ID Format

Each request gets a unique identifier for easy correlation:

```
[timestamp]_[method]_[path]_[hash]
Example: 2023-12-01T10-30-00-123Z_post_api_users_a1b2c3d4
```

### Log Content Examples

#### Request Log (JSON)
```json
{
  "requestId": "2023-12-01T10-30-00-123Z_post_api_users_a1b2c3d4",
  "timestamp": "2023-12-01T10:30:00.123Z",
  "method": "POST",
  "originalUrl": "/api/users",
  "targetUrl": "http://localhost:8080/api/users",
  "headers": {
    "content-type": "application/json",
    "user-agent": "curl/7.68.0"
  },
  "body": {
    "name": "John Doe",
    "email": "john@example.com"
  },
  "query": {},
  "ip": "::1",
  "userAgent": "curl/7.68.0"
}
```

#### Response Log (Human-readable)
```
RESPONSE: 201 Created
Request ID: 2023-12-01T10-30-00-123Z_post_api_users_a1b2c3d4
Timestamp: 2023-12-01T10:30:00.456Z
Content-Type: application/json
Content-Length: 120
Content-Encoding: none
Duration: 333ms

RESPONSE HEADERS:
{
  "content-type": "application/json",
  "content-length": "120"
}

RESPONSE BODY:
{
  "id": 123,
  "name": "John Doe",
  "email": "john@example.com",
  "created": "2023-12-01T10:30:00.456Z"
}
```

### Log Management

- **Automatic Cleanup**: Old logs are automatically deleted when exceeding `maxLogFiles`
- **Rotation**: Newest logs are kept, oldest are removed first
- **Organization**: Logs are separated by type (requests, responses, errors)
- **Compression**: Binary data is efficiently handled without log file bloat

### Configuration Options

```javascript
const options = {
  enableFileLogging: true,      // Enable/disable file logging
  logDirectory: './logs',       // Custom log directory
  maxLogFiles: 1000,           // Maximum files per subdirectory
  compressLogs: false          // Future: compress old logs
};
```

## Example Request Flow

1. Client sends request to: `http://localhost:3000/api/users`
2. Proxy logs the incoming request headers and body
3. Proxy forwards to: `http://localhost:8080/api/users`
4. Target server responds (potentially with compressed data)
5. Proxy logs the complete response including:
   - Status code and headers
   - Decompressed response body
   - Content type information
6. Proxy forwards the exact response to the original caller

**The proxy ensures that the complete response from the target server reaches the original caller without modification.**

## Configuration

You can modify the proxy behavior by editing `proxy-server.js`:

- **CORS settings**: Modify CORS options in `setupMiddleware()`
- **Body size limits**: Adjust `limit` in `express.json()` middleware
- **SSL verification**: Set `secure: true` in proxyOptions for SSL targets
- **Logging format**: Customize logging in `requestLogger` and `responseLogger`

## Development

```bash
# Install nodemon for development
npm install --save-dev nodemon

# Run in development mode with auto-restart
npm run dev
```

## Dependencies

- `express` - Web framework
- `http-proxy-middleware` - Proxy middleware
- `cors` - CORS support
- `zlib` - Built-in Node.js module for compression/decompression
- `nodemon` - Development auto-restart (dev dependency)

## License

MIT