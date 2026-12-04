const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const server = require('../backend/server');

app.whenReady().then(() => {
    server.listen(4000, '127.0.0.1', () => {
        const window = new BrowserWindow({ show: false, width: 1600, height: 1000,
            webPreferences: { nodeIntegration: true, webSecurity: false, backgroundThrottling: false } });
        window.loadFile(path.resolve(__dirname, '../frontend/build/index.html'));
    });
});
app.on('window-all-closed', () => app.quit());
