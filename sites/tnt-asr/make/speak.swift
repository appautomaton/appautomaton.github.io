// Writes one sentence to a file with a voice of macOS and prints when each word starts. Nothing is played.
import AVFoundation
let text = CommandLine.arguments[1], out = URL(fileURLWithPath: CommandLine.arguments[2]), name = CommandLine.arguments[3], rate = Float(CommandLine.arguments[4])!
let synth = AVSpeechSynthesizer(), utterance = AVSpeechUtterance(string: text)
for v in AVSpeechSynthesisVoice.speechVoices() where v.language == "en-US" { FileHandle.standardError.write("\(v.name) \(v.quality.rawValue) \(v.identifier)\n".data(using: .utf8)!) }
utterance.voice = AVSpeechSynthesisVoice.speechVoices().filter { $0.name == name && $0.language == "en-US" }.max { $0.quality.rawValue < $1.quality.rawValue }
utterance.rate = rate
var file: AVAudioFile?, done = false, frames = 0
synth.write(utterance, toBufferCallback: { buffer in
  guard let pcm = buffer as? AVAudioPCMBuffer else { return }
  if pcm.frameLength == 0 { done = true; return }
  if file == nil { file = try! AVAudioFile(forWriting: out, settings: pcm.format.settings, commonFormat: pcm.format.commonFormat, interleaved: pcm.format.isInterleaved) }
  try! file!.write(from: pcm); frames += Int(pcm.frameLength)
}, toMarkerCallback: { markers in
  for m in markers where m.mark == .word { print("word", m.textRange.location, m.textRange.length, m.byteSampleOffset) }
})
let limit = Date().addingTimeInterval(20)
while !done && Date() < limit { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
print("rate", file?.fileFormat.sampleRate ?? 0, "frames", frames)
