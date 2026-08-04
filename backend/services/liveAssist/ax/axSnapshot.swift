// services/liveAssist/ax/axSnapshot.swift
// One-shot CLI: dumps the frontmost app's visible accessibility elements as
// JSON on stdout, plus display geometry so callers can map global point
// coordinates onto a captured display frame. Compiled on demand by
// axGrounding.ts (xcrun swiftc); requires the Accessibility permission, and
// reports {"permission":false} instead of failing when it is missing.

import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

let maxElements = 600
let maxDepth = 28
let maxTextLength = 120

struct ElementRecord: Encodable {
    let role: String
    let title: String
    let desc: String
    let value: String
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

struct DisplayRecord: Encodable {
    let id: UInt32
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

struct Snapshot: Encodable {
    let permission: Bool
    let app: String
    let displays: [DisplayRecord]
    let elements: [ElementRecord]
}

func attr(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: AnyObject?
    let err = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return err == .success ? value : nil
}

func stringAttr(_ element: AXUIElement, _ name: String) -> String {
    guard let raw = attr(element, name) else { return "" }
    if let text = raw as? String { return String(text.prefix(maxTextLength)) }
    if let number = raw as? NSNumber { return number.stringValue }
    return ""
}

func frameOf(_ element: AXUIElement) -> CGRect? {
    guard let posValue = attr(element, kAXPositionAttribute),
          let sizeValue = attr(element, kAXSizeAttribute) else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(posValue as! AXValue, .cgPoint, &point),
          AXValueGetValue(sizeValue as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: point, size: size)
}

func activeDisplays() -> [DisplayRecord] {
    var ids = [CGDirectDisplayID](repeating: 0, count: 16)
    var count: UInt32 = 0
    CGGetActiveDisplayList(16, &ids, &count)
    return (0..<Int(count)).map { i in
        let bounds = CGDisplayBounds(ids[i])
        return DisplayRecord(
            id: ids[i],
            x: bounds.origin.x, y: bounds.origin.y,
            w: bounds.size.width, h: bounds.size.height)
    }
}

func emit(_ snapshot: Snapshot) -> Never {
    let encoder = JSONEncoder()
    let data = (try? encoder.encode(snapshot)) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
    exit(0)
}

guard AXIsProcessTrusted() else {
    emit(Snapshot(permission: false, app: "", displays: [], elements: []))
}

guard let frontApp = NSWorkspace.shared.frontmostApplication else {
    emit(Snapshot(permission: true, app: "", displays: activeDisplays(), elements: []))
}

let appElement = AXUIElementCreateApplication(frontApp.processIdentifier)
// Chromium and Electron apps build their AX tree lazily, only when an
// assistive client announces itself via these attributes.
AXUIElementSetAttributeValue(appElement, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
AXUIElementSetAttributeValue(appElement, "AXManualAccessibility" as CFString, kCFBooleanTrue)

var collected: [ElementRecord] = []

func walk(_ element: AXUIElement, depth: Int) {
    if collected.count >= maxElements || depth > maxDepth { return }
    let frame = frameOf(element)
    if let f = frame {
        // Off-screen or degenerate rects carry no clickable target.
        if f.width >= 3 && f.height >= 3 && f.width < 10_000 {
            let role = stringAttr(element, kAXRoleAttribute)
            let title = stringAttr(element, kAXTitleAttribute)
            let desc = stringAttr(element, kAXDescriptionAttribute)
            let value = stringAttr(element, kAXValueAttribute)
            // Keep only elements a person could point at by name.
            if !title.isEmpty || !desc.isEmpty || (!value.isEmpty && role != "AXStaticText") || role == "AXStaticText" && !value.isEmpty {
                collected.append(ElementRecord(
                    role: role, title: title, desc: desc, value: value,
                    x: f.origin.x, y: f.origin.y, w: f.width, h: f.height))
            }
        }
    }
    guard let childrenRaw = attr(element, kAXChildrenAttribute) as? [AXUIElement] else { return }
    for child in childrenRaw {
        if collected.count >= maxElements { return }
        walk(child, depth: depth + 1)
    }
}

if let windows = attr(appElement, kAXWindowsAttribute) as? [AXUIElement] {
    for window in windows { walk(window, depth: 0) }
}

emit(Snapshot(
    permission: true,
    app: frontApp.localizedName ?? "",
    displays: activeDisplays(),
    elements: collected))
