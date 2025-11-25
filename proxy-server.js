const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const cors = require('cors');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class ProxyServer {
  constructor(targetBaseUrl, port = 3000, options = {}) {
    this.targetBaseUrl = targetBaseUrl;
    this.port = port;
    this.app = express();

    // File logging configuration
    this.enableFileLogging = options.enableFileLogging !== false; // Default: true
    this.logDirectory = options.logDirectory || './logs';
    this.maxLogFiles = options.maxLogFiles || 1000; // Maximum log files to keep
    this.compressLogs = options.compressLogs || false; // Compress old log files
    
    // Security configuration
    this.secure = options.secure === true; // Default: false (insecure/don't verify SSL)

    // Create logs directory if it doesn't exist
    if (this.enableFileLogging) {
      this.setupLogDirectory();
    }

    this.setupMiddleware();
  }

  setupLogDirectory() {
    try {
      if (!fs.existsSync(this.logDirectory)) {
        fs.mkdirSync(this.logDirectory, { recursive: true });
        console.log(`📁 Created log directory: ${this.logDirectory}`);
      }

      // Create subdirectories
      const subdirs = ['requests', 'responses', 'errors'];
      subdirs.forEach(dir => {
        const fullPath = path.join(this.logDirectory, dir);
        if (!fs.existsSync(fullPath)) {
          fs.mkdirSync(fullPath, { recursive: true });
        }
      });

    } catch (error) {
      console.error('❌ Failed to setup log directory:', error.message);
      this.enableFileLogging = false;
    }
  }

  generateRequestId(req) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const method = req.method.toLowerCase();
    const path = req.originalUrl.replace(/[^a-zA-Z0-9-_]/g, '_').substring(0, 50);
    const hash = crypto.createHash('md5').update(`${timestamp}-${method}-${path}`).digest('hex').substring(0, 8);
    return `${timestamp}_${method}_${path}_${hash}`;
  }

  async writeLogFile(filename, content, subdirectory = '') {
    if (!this.enableFileLogging) return;

    try {
      const fullPath = subdirectory ?
        path.join(this.logDirectory, subdirectory, filename) :
        path.join(this.logDirectory, filename);

      await fs.promises.writeFile(fullPath, content, 'utf8');

      // Clean up old log files if needed
      await this.cleanupOldLogs(subdirectory);
    } catch (error) {
      console.error(`❌ Failed to write log file ${filename}:`, error.message);
    }
  }

  async cleanupOldLogs(subdirectory = '') {
    if (this.maxLogFiles <= 0) return;

    try {
      const dirPath = subdirectory ?
        path.join(this.logDirectory, subdirectory) :
        this.logDirectory;

      const files = await fs.promises.readdir(dirPath);
      const logFiles = files
        .filter(file => file.endsWith('.log') || file.endsWith('.json'))
        .map(file => ({
          name: file,
          path: path.join(dirPath, file),
          mtime: fs.statSync(path.join(dirPath, file)).mtime
        }))
        .sort((a, b) => b.mtime - a.mtime); // Sort by modification time (newest first)

      if (logFiles.length > this.maxLogFiles) {
        const filesToDelete = logFiles.slice(this.maxLogFiles);
        for (const file of filesToDelete) {
          await fs.promises.unlink(file.path);
        }
        console.log(`🧹 Cleaned up ${filesToDelete.length} old log files from ${subdirectory || 'root'}`);
      }
    } catch (error) {
      // Silent cleanup errors to not interfere with proxy functionality
    }
  }

  async appendToStreamLog(requestId, content, type = 'response') {
    if (!this.enableFileLogging) return;

    try {
      const streamLogPath = path.join(this.logDirectory, `${requestId}_stream.log`);
      const timestamp = new Date().toISOString();
      const logEntry = `\n=== ${type.toUpperCase()} ===\n[${timestamp}]\n${content}\n`;

      await fs.promises.appendFile(streamLogPath, logEntry, 'utf8');
    } catch (error) {
      console.error(`❌ Failed to append to stream log:`, error.message);
    }
  }

  setupMiddleware() {
    // Enable CORS for all requests
    this.app.use(cors());

    // Parse JSON and URL-encoded bodies
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // Custom request interceptor to log headers and body
    const requestLogger = async (proxyReq, req, res) => {
      const requestId = this.generateRequestId(req);
      req.startTime = Date.now();

      // Store request ID for response logging
      req.requestId = requestId;

      console.log('\n=== INCOMING REQUEST ===');
      console.log(`Request ID: ${requestId}`);
      console.log(`Method: ${req.method}`);
      console.log(`Original URL: ${req.originalUrl}`);
      console.log(`Target URL: ${this.targetBaseUrl}${req.originalUrl}`);

      console.log('\n--- HEADERS ---');
      console.log(JSON.stringify(req.headers, null, 2));

      if (req.body && Object.keys(req.body).length > 0) {
        console.log('\n--- BODY ---');
        console.log(JSON.stringify(req.body, null, 2));
      } else {
        console.log('\n--- BODY ---');
        console.log('No body content');
      }

      console.log('======================\n');

      // Restream parsed body
      if (req.body && Object.keys(req.body).length > 0) {
        const contentType = req.get('Content-Type');
        let bodyData;

        if (contentType && contentType.includes('application/json')) {
          bodyData = JSON.stringify(req.body);
        } else if (contentType && contentType.includes('application/x-www-form-urlencoded')) {
          const searchParams = new URLSearchParams();
          for (const key in req.body) {
             searchParams.append(key, req.body[key]);
          }
          bodyData = searchParams.toString();
        }
        
        if (bodyData) {
            proxyReq.setHeader('Content-Length', Buffer.byteLength(bodyData));
            proxyReq.write(bodyData);
        }
      }

      // Save request to file
      if (this.enableFileLogging) {
        const requestData = {
          requestId,
          timestamp: new Date().toISOString(),
          method: req.method,
          originalUrl: req.originalUrl,
          targetUrl: this.targetBaseUrl + req.originalUrl,
          headers: req.headers,
          body: req.body || null,
          query: req.query,
          params: req.params,
          ip: req.ip || req.connection?.remoteAddress,
          userAgent: req.get('User-Agent')
        };

        const requestLog = {
          type: 'request',
          ...requestData,
          metadata: {
            proxyTarget: this.targetBaseUrl,
            nodeVersion: process.version,
            timestamp: new Date().toISOString()
          }
        };

        // Save as JSON
        await this.writeLogFile(`${requestId}_request.json`, JSON.stringify(requestLog, null, 2), 'requests');

        // Save as human-readable log
        const readableLog = `REQUEST: ${req.method} ${req.originalUrl}
Request ID: ${requestId}
Timestamp: ${new Date().toISOString()}
Target: ${this.targetBaseUrl}${req.originalUrl}
Client IP: ${req.ip || 'unknown'}
User-Agent: ${req.get('User-Agent') || 'unknown'}

HEADERS:
${JSON.stringify(req.headers, null, 2)}

BODY:
${req.body ? JSON.stringify(req.body, null, 2) : 'No body content'}

QUERY PARAMETERS:
${JSON.stringify(req.query, null, 2)}

---
`;

        await this.writeLogFile(`${requestId}_request.log`, readableLog, 'requests');
      }
    };

    // Helper function to decompress response body if needed
    const decompressBody = (body, encoding) => {
      return new Promise((resolve, reject) => {
        if (!body || !encoding || !body.length) {
          return resolve(body);
        }

        switch (encoding) {
          case 'gzip':
            zlib.gunzip(body, (err, result) => {
              if (err) return resolve(body);
              resolve(result);
            });
            break;
          case 'deflate':
            zlib.inflate(body, (err, result) => {
              if (err) return resolve(body);
              resolve(result);
            });
            break;
          case 'br':
            zlib.brotliDecompress(body, (err, result) => {
              if (err) return resolve(body);
              resolve(result);
            });
            break;
          default:
            resolve(body);
        }
      });
    };

    // Custom response interceptor with comprehensive logging
    const responseLogger = async (proxyRes, req, res) => {
      const requestId = req.requestId || this.generateRequestId(req);
      const contentType = (proxyRes.headers['content-type'] || '').toLowerCase();
      const isSSE = contentType.includes('text/event-stream');
      const isChunked = proxyRes.headers['transfer-encoding'] === 'chunked';
      const isStreaming = isSSE || isChunked || contentType.includes('stream');

      console.log('\n=== RESPONSE FROM TARGET ===');
      console.log(`Request ID: ${requestId}`);
      console.log(`Status: ${proxyRes.statusCode} ${proxyRes.statusMessage || ''}`);
      console.log(`HTTP Version: ${proxyRes.httpVersion}`);
      console.log(`Streaming: ${isStreaming ? 'Yes' : 'No'}`);
      console.log('--- RESPONSE HEADERS ---');
      console.log(JSON.stringify(proxyRes.headers, null, 2));

      if (isStreaming) {
        console.log(`\n--- STREAMING RESPONSE DETECTED (${isSSE ? 'SSE' : 'Chunked'}) ---`);
        console.log('Streaming data will be logged as it arrives...\n');

        let eventCount = 0;
        let totalBytes = 0;
        let streamLog = '';

        // Initialize stream log file
        if (this.enableFileLogging) {
          const initialLog = `STREAMING RESPONSE: ${req.method} ${req.originalUrl}
Request ID: ${requestId}
Timestamp: ${new Date().toISOString()}
Status: ${proxyRes.statusCode} ${proxyRes.statusMessage || ''}
Content-Type: ${contentType}
Streaming Type: ${isSSE ? 'Server-Sent Events' : 'Chunked Transfer'}

RESPONSE HEADERS:
${JSON.stringify(proxyRes.headers, null, 2)}

STREAM DATA:
`;
          await this.writeLogFile(`${requestId}_response_stream.log`, initialLog, 'responses');
          await this.appendToStreamLog(requestId, `Stream started - ${isSSE ? 'SSE' : 'Chunked'}`, 'stream_start');
        }

        // For streaming responses, we log data as it arrives without buffering
        const originalWrite = res.write;
        const originalEnd = res.end;

        res.write = function(chunk, encoding) {
          if (chunk) {
            const chunkStr = chunk.toString('utf8');
            totalBytes += chunk.length;

            if (isSSE) {
              // Parse and log SSE events
              const lines = chunkStr.split('\n');
              let sseEventLog = '';

              lines.forEach((line, index) => {
                if (line.startsWith('data: ')) {
                  eventCount++;
                  console.log(`🔵 SSE Event #${eventCount}: ${line.substring(6)}`);
                  sseEventLog += `SSE Event #${eventCount}: ${line.substring(6)}\n`;
                } else if (line.startsWith('event: ')) {
                  console.log(`🏷️  SSE Event Type: ${line.substring(7)}`);
                  sseEventLog += `SSE Event Type: ${line.substring(7)}\n`;
                } else if (line.startsWith('id: ')) {
                  console.log(`🆔 SSE Event ID: ${line.substring(4)}`);
                  sseEventLog += `SSE Event ID: ${line.substring(4)}\n`;
                } else if (line.startsWith('retry: ')) {
                  console.log(`⏱️  SSE Retry: ${line.substring(7)}ms`);
                  sseEventLog += `SSE Retry: ${line.substring(7)}ms\n`;
                } else if (line === '') {
                  console.log('--- End of SSE Event ---');
                  sseEventLog += '--- End of SSE Event ---\n';
                }
              });

              // Log to file asynchronously without blocking
              if (this.enableFileLogging && sseEventLog) {
                const self = this;
                setImmediate(function() {
                  self.appendToStreamLog(requestId, sseEventLog, 'sse_event').catch(err =>
                    console.error('Failed to log SSE event:', err.message)
                  );
                });
              }
            } else {
              // For other streaming content, log the raw data
              console.log(`📦 Chunk (${chunk.length} bytes): ${chunkStr.substring(0, 200)}${chunkStr.length > 200 ? '...' : ''}`);

              if (this.enableFileLogging) {
                const self = this;
                setImmediate(function() {
                  self.appendToStreamLog(requestId, `Chunk (${chunk.length} bytes): ${chunkStr}`, 'chunk').catch(err =>
                    console.error('Failed to log chunk:', err.message)
                  );
                });
              }
            }
          }
          return originalWrite.call(res, chunk, encoding);
        }.bind(this);

        res.end = function(chunk, encoding) {
          console.log(`\n=== STREAM COMPLETED ===`);
          console.log(`Total events: ${eventCount}`);
          console.log(`Total bytes: ${totalBytes}`);
          console.log('========================\n');

          // Log stream completion to file asynchronously without blocking response
          if (this.enableFileLogging) {
            const self = this;
            setImmediate(async function() {
              try {
                const completionLog = `STREAM COMPLETED
Request ID: ${requestId}
End Time: ${new Date().toISOString()}
Total Events: ${eventCount}
Total Bytes: ${totalBytes}
Streaming Type: ${isSSE ? 'Server-Sent Events' : 'Chunked Transfer'}

---`;

                await self.appendToStreamLog(requestId, completionLog, 'stream_end');

                // Save complete response summary as JSON
                const responseSummary = {
                  requestId,
                  timestamp: new Date().toISOString(),
                  type: 'streaming_response',
                  statusCode: proxyRes.statusCode,
                  statusMessage: proxyRes.statusMessage,
                  httpVersion: proxyRes.httpVersion,
                  headers: proxyRes.headers,
                  contentType,
                  streaming: {
                    type: isSSE ? 'sse' : 'chunked',
                    totalEvents: eventCount,
                    totalBytes: totalBytes,
                    duration: Date.now() - (req.startTime || Date.now())
                  }
                };

                await self.writeLogFile(`${requestId}_response_summary.json`, JSON.stringify(responseSummary, null, 2), 'responses');
              } catch (error) {
                console.error('❌ Failed to log stream completion:', error.message);
              }
            });
          }

          // CRITICAL: Send response to client immediately without waiting for logging
          if (chunk) {
            return originalEnd.call(res, chunk, encoding);
          } else {
            return originalEnd.call(res);
          }
        }.bind(this);

      } else {
        // For non-streaming responses, collect data without blocking delivery
        let responseBody = Buffer.alloc(0);
        const originalWrite = res.write;
        const originalEnd = res.end;
        const chunks = [];

        // Intercept response data but don't block the flow
        res.write = function(chunk, encoding) {
          if (chunk) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
          }
          return originalWrite.call(res, chunk, encoding);
        };

        res.end = async function(chunk, encoding) {
          if (chunk) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
          }

          // Combine all chunks
          responseBody = Buffer.concat(chunks);

          // Process and log response asynchronously without blocking
          const self = this;
          setImmediate(async function() {
            try {
              // Log response body if present
              if (responseBody.length > 0) {
                console.log('\n--- RESPONSE BODY ---');

                // Try to decompress if compressed
                const contentEncoding = proxyRes.headers['content-encoding'];
                const contentType = proxyRes.headers['content-type'] || '';

                const decompressedBody = await decompressBody(responseBody, contentEncoding);

                try {
                  // Try to parse as JSON first
                  if (contentType.includes('application/json')) {
                    const jsonData = JSON.parse(decompressedBody.toString());
                    console.log(JSON.stringify(jsonData, null, 2));
                  } else if (contentType.includes('text/') || contentType.includes('application/xml')) {
                    // Log text content directly
                    console.log(decompressedBody.toString('utf8'));
                  } else {
                    // For binary content, show size and type
                    console.log(`Binary data (${decompressedBody.length} bytes) - Content-Type: ${contentType}`);
                  }
                } catch (error) {
                  // If parsing fails, show as text if possible
                  const textContent = decompressedBody.toString('utf8');
                  if (textContent && textContent.length > 0 && /^[\x20-\x7E\s]*$/.test(textContent)) {
                    console.log(textContent);
                  } else {
                    console.log(`Binary data (${decompressedBody.length} bytes) - Content-Type: ${contentType}`);
                  }
                }
              } else {
                console.log('\n--- RESPONSE BODY ---');
                console.log('No response body content');
              }

              console.log('\n=== RESPONSE COMPLETED ===\n');

              // Save response to file asynchronously
              if (self.enableFileLogging) {
                const responseData = {
                  requestId,
                  timestamp: new Date().toISOString(),
                  type: 'response',
                  statusCode: proxyRes.statusCode,
                  statusMessage: proxyRes.statusMessage,
                  httpVersion: proxyRes.httpVersion,
                  headers: proxyRes.headers,
                  contentType,
                  contentEncoding: proxyRes.headers['content-encoding'],
                  contentLength: proxyRes.headers['content-length'],
                  bodySize: responseBody.length,
                  duration: Date.now() - (req.startTime || Date.now())
                };

                // Process body for file logging
                try {
                  const contentEncoding = proxyRes.headers['content-encoding'];
                  const decompressedBody = await decompressBody(responseBody, contentEncoding);
                  let processedBody = null;

                  if (responseBody.length > 0) {
                    if (contentType.includes('application/json')) {
                      try {
                        processedBody = JSON.parse(decompressedBody.toString());
                      } catch (e) {
                        processedBody = decompressedBody.toString('utf8');
                      }
                    } else if (contentType.includes('text/') || contentType.includes('application/xml')) {
                      processedBody = decompressedBody.toString('utf8');
                    } else {
                      // For binary content, store as base64
                      processedBody = {
                        type: 'binary',
                        size: decompressedBody.length,
                        contentType,
                        data: responseBody.length < 10000 ?
                          decompressedBody.toString('base64').substring(0, 1000) + '...' :
                          'Binary data too large to display'
                      };
                    }
                  }

                  responseData.body = processedBody;

                  // Save as JSON
                  await self.writeLogFile(`${requestId}_response.json`, JSON.stringify(responseData, null, 2), 'responses');

                  // Save as human-readable log
                  const readableLog = `RESPONSE: ${proxyRes.statusCode} ${proxyRes.statusMessage || ''}
Request ID: ${requestId}
Timestamp: ${new Date().toISOString()}
Content-Type: ${contentType}
Content-Length: ${responseBody.length}
Content-Encoding: ${contentEncoding || 'none'}
Duration: ${Date.now() - (req.startTime || Date.now())}ms

RESPONSE HEADERS:
${JSON.stringify(proxyRes.headers, null, 2)}

RESPONSE BODY:
${processedBody ?
  (typeof processedBody === 'string' ? processedBody : JSON.stringify(processedBody, null, 2)) :
  'No response body content'}

---
`;

                  await self.writeLogFile(`${requestId}_response.log`, readableLog, 'responses');
                } catch (error) {
                  console.error('❌ Failed to process response body for file logging:', error.message);
                }
              }
            } catch (error) {
              console.error('❌ Error in async response processing:', error.message);
            }
          });

          // CRITICAL: Send response to client immediately without waiting for logging
          if (chunk) {
            return originalEnd.call(res, chunk, encoding);
          } else {
            return originalEnd.call(res);
          }
        }.bind(this);
      }
    };

    // Proxy middleware configuration
    const proxyOptions = {
      target: this.targetBaseUrl,
      changeOrigin: true,
      secure: this.secure, // Set based on configuration (default: false)
      followRedirects: true, // Follow HTTP redirects
      logLevel: 'debug',
      onProxyReq: requestLogger,
      onProxyRes: responseLogger,
      pathRewrite: {
        '^/': '/', // Keep the same path
      },
      // Preserve response headers and status
      selfHandleResponse: false, // Let the middleware handle the response
      // Handle errors
      onError: async (err, req, res) => {
        const requestId = req.requestId || this.generateRequestId(req);

        console.error('\n=== PROXY ERROR ===');
        console.error(`Request ID: ${requestId}`);
        console.error('Error details:', err.message);
        console.error('Request URL:', req.originalUrl);
        console.error('Target URL:', this.targetBaseUrl + req.originalUrl);
        console.error('==================\n');

        // Log error to file
        if (this.enableFileLogging) {
          const errorData = {
            requestId,
            timestamp: new Date().toISOString(),
            type: 'proxy_error',
            error: {
              message: err.message,
              code: err.code,
              stack: err.stack,
              errno: err.errno
            },
            request: {
              method: req.method,
              originalUrl: req.originalUrl,
              targetUrl: this.targetBaseUrl + req.originalUrl,
              headers: req.headers,
              body: req.body,
              query: req.query,
              ip: req.ip,
              userAgent: req.get('User-Agent')
            },
            proxy: {
              target: this.targetBaseUrl,
              nodeVersion: process.version,
              platform: process.platform
            }
          };

          // Save error as JSON
          await this.writeLogFile(`${requestId}_error.json`, JSON.stringify(errorData, null, 2), 'errors');

          // Save human-readable error log
          const readableErrorLog = `PROXY ERROR: ${err.message}
Request ID: ${requestId}
Timestamp: ${new Date().toISOString()}
Request: ${req.method} ${req.originalUrl}
Target: ${this.targetBaseUrl}${req.originalUrl}
Client IP: ${req.ip || 'unknown'}
User-Agent: ${req.get('User-Agent') || 'unknown'}

ERROR DETAILS:
Message: ${err.message}
Code: ${err.code || 'N/A'}
Stack: ${err.stack || 'No stack trace available'}

REQUEST HEADERS:
${JSON.stringify(req.headers, null, 2)}

REQUEST BODY:
${req.body ? JSON.stringify(req.body, null, 2) : 'No body content'}

PROXY CONFIGURATION:
Target: ${this.targetBaseUrl}
Node Version: ${process.version}
Platform: ${process.platform}

---
`;

          await this.writeLogFile(`${requestId}_error.log`, readableErrorLog, 'errors');
        }

        // Ensure error response is sent to client
        if (!res.headersSent) {
          res.status(502).json({
            error: 'Proxy Error',
            message: 'Failed to connect to target server',
            target: this.targetBaseUrl,
            details: err.message,
            requestId,
            timestamp: new Date().toISOString()
          });
        }
      },
      // Handle proxy events
      onProxyReqWs: (proxyReq, req, socket, options, head) => {
        console.log('\n=== WEBSOCKET REQUEST ===');
        console.log(`WS URL: ${req.url}`);
        console.log(`Target: ${this.targetBaseUrl}${req.url}`);
        console.log('========================\n');
      }
    };

    // Create and use the proxy middleware
    const proxy = createProxyMiddleware(proxyOptions);

    // Apply proxy to all routes
    this.app.use('/', proxy);

    // Health check endpoint
    this.app.get('/health', (req, res) => {
      res.json({
        status: 'healthy',
        target: this.targetBaseUrl,
        timestamp: new Date().toISOString()
      });
    });

    // Root endpoint to show proxy info
    this.app.get('/', (req, res) => {
      res.json({
        message: 'Proxy Server Running',
        target: this.targetBaseUrl,
        endpoints: {
          health: '/health',
          proxy: 'All other requests are proxied'
        }
      });
    });
  }

  start() {
    this.app.listen(this.port, () => {
      console.log(`🚀 Proxy server running on port ${this.port}`);
      console.log(`📡 Forwarding requests to: ${this.targetBaseUrl}`);
      console.log(`📊 Health check: http://localhost:${this.port}/health`);
      console.log(`🔍 All requests will be logged with headers and body\n`);
    });
  }
}

// Usage example
if (require.main === module) {
  // Parse command line arguments
  const args = process.argv.slice(2);
  const targetBaseUrl = args[0] || 'http://localhost:8080';
  const port = parseInt(args[1]) || 3000;

  // Parse optional configuration from command line
  const options = {
    enableFileLogging: true,
    logDirectory: './logs',
    maxLogFiles: 1000,
    compressLogs: false,
    secure: false // Default to false
  };

  // Check for --no-file-logging flag
  if (args.includes('--no-file-logging')) {
    options.enableFileLogging = false;
  }

  // Check for --secure flag (enable SSL verification)
  if (args.includes('--secure')) {
    options.secure = true;
  }

  // Parse custom log directory
  const logDirIndex = args.indexOf('--log-dir');
  if (logDirIndex !== -1 && args[logDirIndex + 1]) {
    options.logDirectory = args[logDirIndex + 1];
  }

  // Parse max log files
  const maxLogsIndex = args.indexOf('--max-logs');
  if (maxLogsIndex !== -1 && args[maxLogsIndex + 1]) {
    options.maxLogFiles = parseInt(args[maxLogsIndex + 1]) || 1000;
  }

  console.log('🔧 Starting proxy server...');
  console.log(`🎯 Target: ${targetBaseUrl}`);
  console.log(`🌐 Port: ${port}`);
  console.log(`🔒 SSL Verification: ${options.secure ? 'Enabled' : 'Disabled (Insecure)'}`);
  console.log(`📁 File Logging: ${options.enableFileLogging ? 'Enabled' : 'Disabled'}`);
  if (options.enableFileLogging) {
    console.log(`📂 Log Directory: ${options.logDirectory}`);
    console.log(`📊 Max Log Files: ${options.maxLogFiles}`);
  }
  console.log('');

  const proxyServer = new ProxyServer(targetBaseUrl, port, options);
  proxyServer.start();
}

module.exports = ProxyServer;