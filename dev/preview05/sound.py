#!/usr/bin/env python3
"""Windowlight — an original circular score. python3 sound.py output.wav [seconds]"""

import argparse
from array import array
from math import cos, exp, isfinite, log10, pi, sin, sqrt, tanh, tau
from random import Random
import sys
import wave

RATE = 48000
SCORE = 12.0


def compose(frames):
    # Cue positions are written in seconds on the 12 s animatic. Only the
    # envelopes and phrasing follow the edit; oscillator pitch stays put.
    clock = frames / SCORE
    left, right = [0.0] * frames, [0.0] * frames
    rng = Random(51206)

    def tone(at, length, note, level, pan, kind):
        off = round(at * clock)
        n = max(2, round(length * clock))
        w = tau * 440 * 2 ** ((note - 69) / 12) / RATE
        l, r = level * sqrt((1 - pan) / 2), level * sqrt((1 + pan) / 2)
        phase = rng.random() * tau
        if kind in ('bow', 'bass'):
            # The players drift independently, rolling into each chord.
            vibrato = rng.uniform(3.7, 5.2) * tau / RATE
            depth = .023 if kind == 'bass' else .105
            for i in range(n):
                u = i / n
                attack = min(1., u * 4.5)
                release = min(1., (1 - u) * 3.7)
                env = (.5 - .5 * cos(pi * attack * release)) * (.8 + .2 * sin(pi * u))
                p = w * i + phase + depth * sin(vibrato * i + phase)
                y = env * (sin(p) + .31 * sin(2 * p + .4) + .14 * sin(3 * p - .8)
                           + .055 * sin(4 * p) + .035 * sin(5 * p + .8))
                j = (off + i) % frames
                left[j] += l * y
                right[j] += r * y
        else:
            # Damp the upper modes early, leaving the wood singing. At the
            # window a single glass strike has a longer, slightly split rim.
            bell = kind == 'glass'
            attack = max(1, min(.008 * RATE, n * .045))
            for i in range(n):
                u = i / n
                env = min(1., i / attack, (1 - u) * 7) * exp(-4.1 * u)
                p = w * i
                if bell:
                    y = (.77 * sin(p) + .23 * sin(1.0024 * p) + .32 * sin(.5 * p)
                         + exp(-8 * u) * (.17 * sin(2.006 * p) + .075 * sin(2.71 * p)))
                else:
                    y = (sin(p) + .32 * exp(-2 * u) * sin(2.001 * p + .6)
                         + exp(-9 * u) * (.22 * sin(3.005 * p) + .085 * sin(5.02 * p))
                         + .12 * sin(1.003 * p + .4))
                j = (off + i) % frames
                left[j] += l * env * y
                right[j] += r * env * y

    # Eight bars of 6/8. The final low D is tied over the loop boundary.
    # Rising inner voice, then a suspended A and a long breath before home.
    chords = [
        (0,    3.0, 38, (57, 62, 66), .83),
        (1.5,  1.5, 42, (57, 61, 64), .89),
        (3,    1.5, 43, (55, 59, 66), .95),
        (4.5,  1.5, 45, (57, 59, 64), 1.0),
        (6,    1.5, 47, (54, 62, 69), 1.1),
        (7.5,  1.5, 43, (55, 59, 66), .93),
        (9,    1.5, 45, (52, 57, 62), .83),
        (10.5, 1.5, 38, (54, 57, 64), .94),
    ]
    for at, span, root, voices, strength in chords:
        if at != 10.5:
            tone(at - (1.5 if not at else 0) - .16, span + .44, root, .255 * strength, 0, 'bass')
        for k, (key, pan) in enumerate(zip(voices, (-.46, .38, -.16))):
            size = 1.24 if at == 9 and k == 2 else 2.02
            tone(at - .28 + k * .047, size, key, .112 * strength, pan, 'bow')
            tone(at - .16 + k * .033, size, key + .048, .056 * strength, -pan, 'bow')
    tone(9.71, .92, 61, .116, .2, 'bow')

    # Felt keys: a three-note launch, a longer answer on the far side of
    # the hoop. A quieter harp hand fills the spaces beneath the melody.
    for at, key, length, volume in (
        (.14, 66, 1.62, .31), (.76, 69, 1.35, .24), (1.48, 76, 2.02, .36),
        (2.48, 73, 1.21, .22), (2.97, 74, 1.88, .31), (3.74, 71, 1.39, .25),
        (4.46, 69, 1.36, .23), (5.19, 71, .93, .2), (5.51, 76, .89, .25),
        (5.98, 78, 2.30, .37), (7.01, 76, 1.12, .19), (7.48, 74, 1.77, .27),
        (8.43, 71, 1.31, .21), (8.98, 69, 1.6, .21), (9.81, 73, .78, .19),
        (10.46, 62, 2.56, .25),
    ):
        tone(at, length, key, volume, .2 * sin(at * .88 - 1.6), 'felt')
    for at, keys in enumerate(((50, 57, 64), (54, 61, 69), (55, 62, 69), (52, 57, 64),
                               (47, 54, 62), (50, 55, 62), (52, 57, 64), (50, 57, 66))):
        for index, (offset, key) in enumerate(zip((.01, .50, 1.025), keys)):
            tone(at * 1.5 + offset + rng.uniform(-.018, .018), 1.53, key,
                 (.165, .114, .083)[index], (-.25, .42, -.49)[index], 'felt')
    tone(10.50, 2.52, 86, .30, .18, 'glass')

    def breath(at, length, volume, start_pan, end_pan, low, high, paper=False):
        # A moving band of air. Two low-pass stages take the edge off the
        # random excitation; the slow stage removes rumble. No open hiss bed.
        n = max(2, round(length * clock))
        off = round(at * clock)
        a, b = 1 - exp(-tau * low / RATE), 1 - exp(-tau * high / RATE)
        gain = volume * sqrt(12 / b)
        x = y = z = 0.
        for i in range(n):
            u = i / n
            sweep = sin(pi * u)
            cutoff = b * (.53 + .47 * sweep)
            x += cutoff * (rng.random() * 2 - 1 - x)
            y += cutoff * (x - y)
            z += a * (y - z)
            amp = gain * sweep * sweep * (y - z)
            if paper:
                amp *= .74 + .26 * sin(43 * u + 21 * u * u) + .18 * sin(149 * u)
            pan = start_pan + (end_pan - start_pan) * u
            j = (off + i) % frames
            left[j] += amp * (.707 - .55 * pan)
            right[j] += amp * (.707 + .55 * pan)

    # Lift and bank, then rush across the hoop and coast toward the window.
    for cue in ((.47, 2.19, .037, -.83, .6, 135, 880), (1.9, 3.02, .016, .72, -.53, 95, 490),
                (4.56, 2.93, .044, -.85, .93, 145, 1010), (5.56, .79, .034, -.8, .85, 410, 2250),
                (6.39, 3.46, .021, .67, -.43, 105, 680), (8.94, 1.56, .016, -.26, .32, 190, 990)):
        breath(*cue)
    for at, pan, weight in ((.32, -.6, .7), (1.23, -.39, 1.), (1.66, -.06, .74),
                            (3.69, .43, .52), (5.62, -.34, .65), (6.13, .54, .75),
                            (7.86, .23, .44), (10.06, .18, .55)):
        breath(at, .29, .024 * weight, pan, pan + .21, 720, 3980, True)
        for _ in range(8):
            pos = pan + rng.uniform(-.12, .12)
            breath(at + rng.uniform(0, .25), rng.uniform(.009, .045),
                   weight * rng.uniform(.014, .041), pos, pos, 1200, 5470, True)

    # Diffuse circular reflections. Each tap reads a previous pass, including
    # tails from the preceding loop, so no cold room or fade at the seam.
    dry = [(x + y) * .5 for x, y in zip(left, right)]
    for channel, delays in ((left, (23, 43, 79, 137, 241)), (right, (29, 53, 89, 151, 229))):
        wet = dry
        for delay, feedback in zip(delays, (.77, -.69, .6, .49, -.35)):
            d = round(delay * RATE / 1000) % frames
            wet = [v + feedback * wet[i - d] for i, v in enumerate(wet)]
        for i, v in enumerate(wet):
            channel[i] += .112 * (v - dry[i])
    return left, right


def loudness(channels):
    """BS.1770 K-weighting at 48 kHz, 400 ms blocks with 75% overlap."""
    energies = []
    for channel in channels:
        a = b = c = d = 0.
        total = 0.
        for i, sample in enumerate(channel, 1):
            shelf = 1.53512485958697 * sample + a
            a = -2.69169618940638 * sample + 1.69065929318241 * shelf + b
            b = 1.19839281085285 * sample - .73248077421585 * shelf
            high = shelf + c
            c = -2 * shelf + 1.99004745483398 * high + d
            d = shelf - .99007225036621 * high
            total += high * high
            if i % 4800 == 0:
                k = i // 4800 - 1
                if len(energies) == k:
                    energies.append(0.)
                energies[k] += total / 4800
                total = 0.
        if len(channel) < 4800:
            if not energies:
                energies.append(0.)
            energies[0] += total / len(channel)
    width = min(4, len(energies))
    blocks = [sum(energies[i:i + width]) / width for i in range(len(energies) - width + 1)]
    blocks = [v for v in blocks if v > 10 ** ((-70 + .691) / 10)]
    if not blocks:
        raise ValueError('No audible audio blocks')
    threshold = .1 * sum(blocks) / len(blocks)
    gated = [v for v in blocks if v >= threshold]
    return -.691 + 10 * log10(sum(gated) / len(gated))


def render(path, seconds):
    frames = round(seconds * RATE)
    channels = compose(frames)
    gain = 10 ** ((-16 - loudness(channels)) / 20)
    peak = 0.
    for channel in channels:
        for i, value in enumerate(channel):
            x = value * gain
            if abs(x) > .67:
                x = (.67 + .19 * tanh((abs(x) - .67) / .19)) * (1 if x > 0 else -1)
            peak = max(peak, abs(x))
            channel[i] = x
    pcm = array('h', (round(x * 32767) for pair in zip(*channels) for x in pair))
    if sys.byteorder == 'big':
        pcm.byteswap()
    with wave.open(path, 'wb') as output:
        output.setparams((2, 2, RATE, frames, 'NONE', 'not compressed'))
        output.writeframes(pcm.tobytes())
    print(f'{frames} frames, {RATE} Hz stereo, {loudness(channels):.2f} LUFS, '
          f'peak {20 * log10(peak):.2f} dBFS')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output')
    parser.add_argument('seconds', nargs='?', type=float, default=SCORE)
    args = parser.parse_args()
    if not isfinite(args.seconds) or args.seconds < .1:
        parser.error('seconds must be finite and at least 0.1')
    render(args.output, args.seconds)
