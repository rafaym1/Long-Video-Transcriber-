import { spawn } from 'child_process'
import ffmpeg from 'fluent-ffmpeg'
import ffmpegPath from 'ffmpeg-static'
import { existsSync } from 'fs'
import path from 'path'
import readline from 'readline'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(__dirname, 'transcribe_audio.py')

ffmpeg.setFfmpegPath(ffmpegPath)

// Extract the audio track as 16 kHz mono 16-bit WAV, which is what Whisper expects
export function extractAudio(videoPath, wavPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioCodec('pcm_s16le')
      .format('wav')
      .output(wavPath)
      .on('end', resolve)
      .on('error', err => reject(new Error(`Could not extract audio: ${err.message}`)))
      .run()
  })
}

// Use the project's .venv Python if present, otherwise fall back to PYTHON env / system python
function pythonPath() {
  if (process.env.PYTHON) return process.env.PYTHON
  const root = path.join(__dirname, '..')
  const win = path.join(root, '.venv', 'Scripts', 'python.exe')
  const nix = path.join(root, '.venv', 'bin', 'python')
  if (existsSync(win)) return win
  if (existsSync(nix)) return nix
  return 'python'
}

function timestamp(seconds) {
  const s = Math.floor(seconds)
  const h = String(Math.floor(s / 3600)).padStart(2, '0')
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const sec = String(s % 60).padStart(2, '0')
  return `${h}:${m}:${sec}`
}

// Transcribe speech in a 16 kHz mono WAV locally with faster-whisper.
// onStatus(message, current, total) reports progress; onLine(text) receives each transcript line.
// Returns a handle with .done (Promise) and .kill().
export function transcribeSpeech(wavPath, { onStatus, onLine }) {
  const model = process.env.WHISPER_MODEL || 'small'
  const child = spawn(pythonPath(), ['-I', SCRIPT, wavPath, model], {
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
  })

  let duration = 0
  let stderr = ''
  child.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-4000) })

  const rl = readline.createInterface({ input: child.stdout })
  rl.on('line', line => {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    if (msg.type === 'status') {
      onStatus(msg.message, 0, 1)
    } else if (msg.type === 'info') {
      duration = msg.duration
      onStatus(`Transcribing ${timestamp(duration)} of audio (language: ${msg.language})...`, 0, duration)
    } else if (msg.type === 'segment') {
      onLine(`[${timestamp(msg.start)}] ${msg.text}\n`)
      onStatus(`Transcribed ${timestamp(msg.end)} of ${timestamp(duration)}`, msg.end, duration || 1)
    }
  })

  const done = new Promise((resolve, reject) => {
    child.on('error', err => reject(new Error(`Could not start Python: ${err.message}`)))
    child.on('close', code => {
      if (code === 0 || child.killed) resolve()
      else {
        const lastLine = stderr.trim().split('\n').pop() || `exit code ${code}`
        reject(new Error(`Speech transcription failed: ${lastLine}`))
      }
    })
  })

  return { done, kill: () => child.kill() }
}
