// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Records one window or one region of a Mac, or a whole screen when it is told to. bin/recording compiles and starts it.
//
//   recorder list
//   recorder record --out <file.mov> (--window <id> | --region <x,y,width,height> | --screen <display id>)
//
// It writes one line of JSON for each event: {"window":...}, {"first":...}, {"ended":...} or {"error":...}. SIGINT ends it.
//
// Each picture has the time at which the system showed it, and the file keeps that time. macOS sends a picture when something
// changes, so the time between two pictures is not constant. A screen that stands still sends none.

import AVFoundation
import CoreGraphics
import Foundation
import ScreenCaptureKit

struct Refusal: Error { let text: String }

func say(_ values: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: values, options: [.sortedKeys]) else { return }
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func wallClock(_ date: Date) -> String {
  let format = ISO8601DateFormatter()
  format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return format.string(from: date)
}

func hostTime() -> CMTime { CMClockGetTime(CMClockGetHostTimeClock()) }

@available(macOS 14.0, *)
final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate {
  private let writer: AVAssetWriter
  private let input: AVAssetWriterInput
  private var started = false
  private var written = 0
  private var refused = 0
  private var last = CMTime.invalid
  let queue = DispatchQueue(label: "recorder.pictures")
  var failed: ((Error) -> Void)?

  init(file: URL, width: Int, height: Int) throws {
    writer = try AVAssetWriter(outputURL: file, fileType: .mov)
    // A machine that stops in the middle leaves a file that plays up to the last of these.
    writer.movieFragmentInterval = CMTime(seconds: 10, preferredTimescale: 600)
    input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: width > 4096 || height > 2304 ? AVVideoCodecType.hevc : AVVideoCodecType.h264,
      AVVideoWidthKey: width,
      AVVideoHeightKey: height,
    ])
    input.expectsMediaDataInRealTime = true
    input.mediaTimeScale = 90000
    super.init()
    writer.add(input)
    guard writer.startWriting() else { throw writer.error ?? Refusal(text: "the file cannot be written") }
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
    // A sample with no picture says that the screen has not changed.
    guard type == .screen, sample.isValid, sample.imageBuffer != nil else { return }
    let time = sample.presentationTimeStamp
    if !started {
      started = true
      writer.startSession(atSourceTime: time)
      // The time of a sample is that of the host clock. So its age gives the wall clock of the picture.
      let age = CMTimeGetSeconds(hostTime() - time)
      let known = age >= 0 && age < 5
      say(["first": wallClock(Date().addingTimeInterval(known ? -age : 0)), "hostClock": known])
    }
    guard !last.isValid || time > last else { return }
    last = time
    if input.isReadyForMoreMediaData && input.append(sample) { written += 1 } else { refused += 1 }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) { failed?(error) }

  func finish() async {
    let end = queue.sync { () -> CMTime in
      let now = hostTime()
      // The last picture stays in the file until now, because it was on the screen until now.
      if started { writer.endSession(atSourceTime: now > last ? now : last) }
      input.markAsFinished()
      return now
    }
    let wall = Date().addingTimeInterval(-CMTimeGetSeconds(hostTime() - end))
    guard started else { return say(["error": "macOS sent no picture"]) }
    await writer.finishWriting()
    if writer.status == .completed { say(["ended": wallClock(wall), "pictures": written, "refused": refused]) }
    else { say(["error": "the file is not complete: \(writer.error?.localizedDescription ?? "no cause")"]) }
  }
}

@available(macOS 14.0, *)
func target(_ options: [String: String]) async throws -> (SCContentFilter, SCStreamConfiguration) {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  let settings = SCStreamConfiguration()
  let filter: SCContentFilter
  var size: CGSize
  if let id = options["window"] {
    guard let window = content.windows.first(where: { String($0.windowID) == id }) else { throw Refusal(text: "there is no window \(id) on the screen") }
    filter = SCContentFilter(desktopIndependentWindow: window)
    size = filter.contentRect.size
  } else if let text = options["region"] {
    let numbers = text.split(separator: ",").compactMap { Double($0) }
    guard numbers.count == 4, numbers[2] > 0, numbers[3] > 0 else { throw Refusal(text: "a region is x,y,width,height") }
    let region = CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3])
    guard let display = content.displays.first(where: { $0.frame.contains(region) }) else { throw Refusal(text: "no display holds the whole region") }
    filter = SCContentFilter(display: display, excludingWindows: [])
    settings.sourceRect = region.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
    size = region.size
  } else if let id = options["screen"] {
    guard let display = content.displays.first(where: { String($0.displayID) == id || id == "main" && $0.displayID == CGMainDisplayID() }) else { throw Refusal(text: "there is no display \(id)") }
    filter = SCContentFilter(display: display, excludingWindows: [])
    size = display.frame.size
  } else {
    throw Refusal(text: "say what to record: --window, --region or --screen")
  }
  let scale = CGFloat(filter.pointPixelScale)
  settings.width = Int(size.width * scale) / 2 * 2
  settings.height = Int(size.height * scale) / 2 * 2
  settings.scalesToFit = true
  settings.showsCursor = true
  settings.minimumFrameInterval = CMTime(value: 1, timescale: 60)
  settings.queueDepth = 8
  settings.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
  return (filter, settings)
}

@available(macOS 14.0, *)
func record(_ options: [String: String]) async throws {
  guard let out = options["out"] else { throw Refusal(text: "--out is missing") }
  let (filter, settings) = try await target(options)
  let recorder = try Recorder(file: URL(fileURLWithPath: out), width: settings.width, height: settings.height)
  let stream = SCStream(filter: filter, configuration: settings, delegate: recorder)
  try stream.addStreamOutput(recorder, type: .screen, sampleHandlerQueue: recorder.queue)

  var signals: [DispatchSourceSignal] = []
  let end = AsyncStream<Error?> { ends in
    recorder.failed = { ends.yield($0) }
    for number in [SIGINT, SIGTERM] {
      signal(number, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
      source.setEventHandler { ends.yield(nil) }
      source.resume()
      signals.append(source)
    }
  }
  say(["width": settings.width, "height": settings.height])
  try await stream.startCapture()
  var cause: Error?
  for await error in end { cause = error; break }
  if cause == nil { try? await stream.stopCapture() }
  // A window that closes ends the stream. What came before it is a good recording.
  if let cause { say(["stopped": cause.localizedDescription]) }
  await recorder.finish()
  _ = signals
}

@main
struct Program {
  static func main() async {
    let words = Array(CommandLine.arguments.dropFirst())
    var options: [String: String] = [:]
    for (index, word) in words.enumerated() where word.hasPrefix("--") && index + 1 < words.count { options[String(word.dropFirst(2))] = words[index + 1] }
    guard #available(macOS 14.0, *) else { say(["error": "this needs macOS 14 or later"]); exit(1) }
    guard CGPreflightScreenCaptureAccess() else {
      CGRequestScreenCaptureAccess()
      say(["error": "permission"])
      exit(3)
    }
    do {
      if words.first == "list" {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        for window in content.windows where window.frame.width > 100 && window.frame.height > 100 {
          say(["window": Int(window.windowID), "app": window.owningApplication?.applicationName ?? "", "title": window.title ?? "", "width": Int(window.frame.width), "height": Int(window.frame.height)])
        }
      } else {
        try await record(options)
      }
      exit(0)
    } catch {
      say(["error": (error as? Refusal)?.text ?? error.localizedDescription])
      exit(1)
    }
  }
}
