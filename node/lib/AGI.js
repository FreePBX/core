const {spawn} = require('child_process');
const EventEmitter = require('events');
const path = require('path');

class AGI extends EventEmitter {
	constructor(settings) {
		super();
		this.args = [];
		this.settings = settings;
		this.agiScript = null;
		this.exited = false;

		let i = 1;
		while(typeof settings['agi_arg_'+i] !== "undefined") {
			this.args.push(settings['agi_arg_'+i]);
			i++;
		}
	}

	kill() {
		if (this.agiScript && !this.agiScript.killed) {
			this.agiScript.kill();
		}
	}

	/**
	 * Finalize the AGI session exactly once.
	 * @param {integer|null} code
	 * @param {string|null} signal
	 * @param {string} [reason]
	 */
	finalize(code, signal, reason) {
		if (this.exited) {
			return;
		}
		this.exited = true;
		if (reason) {
			console.log(`[${this.settings.agi_port}] ${reason}`);
		}
		this.emit('exit', code, signal);
	}

	/**
	 * Resolve an AGI script only if it stays inside ASTAGIDIR.
	 * Absolute paths and parent-directory traversal are rejected.
	 */
	resolveSafeScript(scriptName, agiDir) {
		if (!scriptName || typeof scriptName !== 'string') {
			return null;
		}
		if (scriptName.indexOf('\0') !== -1 || /[\x00-\x1f]/.test(scriptName)) {
			return null;
		}
		if (path.isAbsolute(scriptName)) {
			return null;
		}
		const root = path.resolve(agiDir);
		const resolved = path.resolve(root, scriptName);
		if (resolved !== root && !resolved.startsWith(root + path.sep)) {
			return null;
		}
		return resolved;
	}

	/**
	 * Launch AGI Script
	 */
	launch() {
		if (this.exited) {
			return;
		}
		const agiDir = this.settings.agi_ASTAGIDIR || process.env.ASTAGIDIR || '/var/lib/asterisk/agi-bin';
		const scriptPath = this.resolveSafeScript(this.settings.agi_network_script, agiDir);
		if (!scriptPath) {
			this.finalize(1, null, `Rejected AGI script: ${this.settings.agi_network_script}`);
			return;
		}
		console.log(`[${this.settings.agi_port}] Launching ${scriptPath} with args: ${this.args.join(',')}`);

		this.agiScript = spawn(scriptPath, this.args, {cwd: agiDir, shell: false});
		this.agiScript.stdout.on('data', this.scriptStdout.bind(this));
		this.agiScript.on('exit', this.scriptExit.bind(this));
		this.agiScript.on('error', this.scriptError.bind(this));

		this.agiScript.stdout.on('error', (error) => {
			console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] <<< ${JSON.stringify(error)}`);
		});
		this.agiScript.stdin.on('error', (error) => {
			console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] >>> ${JSON.stringify(error)}`);
		});

		//push settings to script
		if (this.agiScript.stdin && !this.agiScript.stdin.destroyed && this.agiScript.stdin.writable) {
			for (var key in this.settings) {
				console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] >>> ${key}: ${this.settings[key]}`);
				this.agiScript.stdin.write(key+": "+this.settings[key]+"\n");
			}
			console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] >>> `);
			//done pushing settings return two newlines to tell script settings are over
			this.agiScript.stdin.write("\n\n");
		}
	}

	/**
	 * Called when the AGI Script fails to spawn or emits a child-process error
	 * @param {Error} err
	 */
	scriptError(err) {
		this.finalize(1, null, `Failed to execute AGI script ${this.settings.agi_network_script}: ${err.message}`);
	}

	/**
	 * Called when the AGI Script terminates
	 * @param {integer} code
	 * @param {string} signal
	 */
	scriptExit(code, signal) {
		this.finalize(code, signal, `Script ended with code ${code} and signal ${signal}`);
	}

	/**
	 * Called when the script sends data from STDOUT
	 * @param {string} data String of data from STDOUT from Script
	 */
	scriptStdout(data) {
		console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] <<< ${data.toString('utf8').trim()}`);
		this.emit('data', data);
	}

	/**
	 * Called when data needs to be sent to the script over STDIN
	 * @param {string} data String of data to send to STDIN to script
	 */
	scriptStdin(data) {
		if(!this.exited && data.trim() === 'HANGUP') {
			console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] >>> SENT HANGUP TO RUNNING AGI, KILLING AGI `);
			//channel is now dead so hangup
			this.kill();
		} else if(!this.exited && this.agiScript && this.agiScript.stdin && !this.agiScript.stdin.destroyed && this.agiScript.stdin.writable) {
			console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] >>> ${data.trim()}`);
			this.agiScript.stdin.write(data+"\n");
		} else if(this.exited) {
			console.log(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] >>TRIED TO SEND TO DEAD AGI>> ${data.trim()} `);
		} else {
			console.error(`[${this.settings.agi_port}][${this.settings.agi_uniqueid}] Strange state?????????`);
		}
	}
}

module.exports = AGI