// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "GainPath",
    platforms: [
        .iOS(.v17)
    ],
    products: [
        .library(
            name: "GainPath",
            targets: ["GainPath"]
        )
    ],
    targets: [
        .target(
            name: "GainPath",
            path: "Sources/GainPath"
        )
    ]
)
