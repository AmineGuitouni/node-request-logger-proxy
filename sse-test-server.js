const express = require('express');

const app = express();
const PORT = 8080;

// SSE endpoint
app.get('/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });

  let eventCount = 0;

  // Send events every 2 seconds
  const interval = setInterval(() => {
    eventCount++;
    const timestamp = new Date().toISOString();

    // Send different types of SSE events
    if (eventCount % 3 === 0) {
      // Event with type and ID
      res.write(`event: temperature\n`);
      res.write(`id: temp-${eventCount}\n`);
      res.write(`data: {"temperature": ${20 + Math.random() * 10}, "timestamp": "${timestamp}"}, "event": ${eventCount}}\n\n`);
    } else if (eventCount % 3 === 1) {
      // Simple data event
      res.write(`data: {"message": "Regular update ${eventCount}", "timestamp": "${timestamp}"}}\n\n`);
    } else {
      // Event with retry
      res.write(`retry: 5000\n`);
      res.write(`data: {"retry_example": true, "event": ${eventCount}, "timestamp": "${timestamp}"}}\n\n`);
    }

    // Stop after 10 events
    if (eventCount >= 10) {
      clearInterval(interval);
      res.write('event: close\n');
      res.write('data: {"message": "Stream completed"}\n\n');
      res.end();
    }
  }, 2000);

  // Handle client disconnect
  req.on('close', () => {
    clearInterval(interval);
    console.log('Client disconnected from SSE stream');
  });
});

// Regular JSON endpoint for comparison
app.get('/api/users', (req, res) => {
  res.json({
    users: [
      { id: 1, name: 'John Doe', email: 'john@example.com' },
      { id: 2, name: 'Jane Smith', email: 'jane@example.com' }
    ],
    timestamp: new Date().toISOString()
  });
});

app.listen(PORT, () => {
  console.log(`🚀 SSE Test Server running on http://localhost:${PORT}`);
  console.log(`📡 SSE Endpoint: http://localhost:${PORT}/events`);
  console.log(`🔗 Test API: http://localhost:${PORT}/api/users`);
  console.log('\n📝 Usage Examples:');
  console.log(`curl -N http://localhost:${PORT}/events`);
  console.log(`# Or start the proxy server and test: node proxy-server.js http://localhost:${PORT}`);
});