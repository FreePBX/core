const net = require('net');
const carrier = require('./lib/carrier.js');
const AGI = require('./lib/AGI.js');

process.env.ASTAGIDIR = process.env.ASTAGIDIR ? process.env.ASTAGIDIR : '/var/lib/asterisk/agi-bin';

process.chdir(process.env.ASTAGIDIR);

const server = net.createServer((sock) => {
	let init = false;
	let settings = {};
	let agi = null;
	let port = sock.remotePort;
	console.log(`[${port}] Asterisk connection opened`);

	const cleanup = () => {
		if (agi) {
			if (!agi.exited) {
				agi.kill();
			}
			agi = null;
		}
	};

	carrier.carry(sock, function(line) {
		if(!line.length) { //line is blank (technically two newlines)
			init = true;
			settings.agi_ASTAGIDIR = process.env.ASTAGIDIR;
			settings.agi_port = port;
			agi = new AGI(settings);
			agi.on('exit',(code, signal) => {
				if (!sock.destroyed) {
					sock.end();
				}
			});
			agi.on('data',(data) => {
				if (!sock.destroyed && sock.writable) {
					sock.write(data.toString('utf8'));
				}
			});
			agi.launch();
			return;
		}
		if(!init) {
			let idx = line.indexOf(":");
			if (idx <= 0) {
				return;
			}
			let key = line.substring(0,idx).trim();
			if (!/^agi_[A-Za-z0-9_]+$/.test(key)) {
				return;
			}
			settings[key] = line.substring(idx+1).trim();
		} else if (agi) {
			agi.scriptStdin(line);
		}
	});
	sock.on('close', () => {
		cleanup();
		console.log(`[${port}] Asterisk connection closed`);
	});
	sock.on('error', (err) => {
		console.log(`[${port}] Asterisk connection error: ${err.message}`);
		cleanup();
	});
});

server.listen(4573, "127.0.0.1");
console.log(`FastAGI Server is ready to process calls`);
