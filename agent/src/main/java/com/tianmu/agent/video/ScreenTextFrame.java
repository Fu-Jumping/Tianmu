package com.tianmu.agent.video;

import com.tianmu.agent.core.AgentException;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Base64;
import javax.imageio.ImageIO;

/** Attach a detail strip inside the same sampled image, never as an extra time point. */
final class ScreenTextFrame {
    private ScreenTextFrame() {}

    static String enlarge(String original) {
        try {
            var frame = FrameComposer.decode(original);
            int w = frame.getWidth(), h = frame.getHeight();
            if (w < 320 || h < 180 || h > w * 3 / 4) return original;
            int strip = Math.min(w - h - 4, w / 3);
            var detail = denseRegion(frame, w / 2, strip / 2);
            if (detail == null) return original;
            var image = new BufferedImage(w, h + 4 + strip, BufferedImage.TYPE_INT_RGB);
            var g = image.createGraphics();
            try {
                g.drawImage(frame, 0, 0, null);
                g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                g.drawImage(detail, 0, h + 4, w, strip, null);
            } finally {
                g.dispose();
            }
            var out = new ByteArrayOutputStream();
            if (!ImageIO.write(image, "jpeg", out) || out.size() > 105_000) return original;
            return Base64.getEncoder().encodeToString(out.toByteArray());
        } catch (IOException | IllegalArgumentException | AgentException e) {
            return original;
        }
    }

    // Count sharp horizontal brightness changes over a sliding window. Avoid the subtitle band.
    private static BufferedImage denseRegion(BufferedImage image, int width, int height) {
        int w = image.getWidth(), rows = image.getHeight() * 4 / 5;
        int[] sums = new int[w + 1];
        int[][] ring = new int[height][w + 1];
        int best = width * height / 50; // Require edges in at least 2% of the window.
        int left = -1, top = 0;
        for (int y = 0; y < rows; y++) {
            int[] line = ring[y % height];
            int previous = 0, edges = 0;
            for (int x = 1; x <= w; x++) {
                int rgb = image.getRGB(x - 1, y);
                int brightness = ((rgb >> 16 & 255) + 2 * (rgb >> 8 & 255) + (rgb & 255)) / 4;
                if (x > 1 && Math.abs(brightness - previous) >= 55) edges++;
                previous = brightness;
                sums[x] += edges - line[x];
                line[x] = edges;
                if (x >= width && y + 1 >= height && sums[x] - sums[x - width] > best) {
                    best = sums[x] - sums[x - width];
                    left = x - width;
                    top = y + 1 - height;
                }
            }
        }
        return left < 0 ? null : image.getSubimage(left, top, width, height);
    }
}
