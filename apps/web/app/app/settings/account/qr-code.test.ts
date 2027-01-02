import { describe, expect, test } from "bun:test"
import { encode } from "uqr"
import { qrPath } from "./qr-code"

/** Draws the path into squares again. */
function squaresOf(path: string, size: number): boolean[][] {
  const squares = Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let i = 0; i < Number(width); i++) squares[Number(y)]![Number(x) + i] = true
  }
  return squares
}

describe("account/qr code", () => {
  test("the picture has exactly the dark squares of the code", () => {
    const { data } = encode("otpauth://totp/Unsealed%20CRM:ada%40example.com?secret=ABCDEFGH", {
      border: 2,
    })
    expect(squaresOf(qrPath(data), data.length)).toEqual(data)
  })
})
