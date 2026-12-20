import { parseAssetImageUrl } from "@publix/dtp-storage";
import { describe, expect, it } from "vitest";
import { scanAssetPlacements } from "./content-scanner";

const imageFrame = (frameId: string, url: string): Record<string, unknown> => ({
  type: "frame",
  id: frameId,
  left: 0,
  top: 0,
  width: 10,
  height: 10,
  children: { type: "image", url, dpi: 72 },
});

describe("content-scanner", () => {
  it("extracts placements from two image frames using the URL contract", () => {
    const data = {
      pages: [
        {
          id: "page-1",
          children: [imageFrame("frame-1", "dtp-asset/asset-one/2"), imageFrame("frame-2", "dtp-asset/asset-two/5")],
        },
      ],
    };

    expect(parseAssetImageUrl("dtp-asset/abc/2")).toEqual({ assetUid: "abc", placedVersionNo: 2 });
    expect(scanAssetPlacements(data)).toEqual([
      { frameId: "frame-1", assetUid: "asset-one", placedVersionNo: 2 },
      { frameId: "frame-2", assetUid: "asset-two", placedVersionNo: 5 },
    ]);
  });

  it("skips image URLs that do not follow the dtp-asset contract", () => {
    const data = {
      pages: [
        {
          children: [
            imageFrame("frame-1", "IMAGE/legacy-asset"),
            imageFrame("frame-2", "https://example.com/image.png"),
            imageFrame("frame-3", "dtp-asset/valid/1"),
          ],
        },
      ],
    };
    expect(scanAssetPlacements(data)).toEqual([
      { frameId: "frame-3", assetUid: "valid", placedVersionNo: 1 },
    ]);
  });

  it("walks nested frames, tables, spreads, and masters", () => {
    const data = {
      pages: [
        {
          id: "page-1",
          children: [
            {
              type: "frame",
              id: "outer",
              children: [
                imageFrame("nested-a", "dtp-asset/asset-a/1"),
                {
                  type: "frame",
                  id: "table-frame",
                  children: {
                    type: "table",
                    rows: [
                      {
                        type: "tr",
                        children: [
                          {
                            type: "td",
                            children: [imageFrame("cell-frame", "dtp-asset/asset-b/3")],
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
      masters: [
        {
          pages: [
            {
              children: [imageFrame("master-frame", "dtp-asset/asset-c/4")],
            },
          ],
        },
      ],
    };

    expect(scanAssetPlacements(data).map((ref) => ref.frameId)).toEqual([
      "nested-a",
      "cell-frame",
      "master-frame",
    ]);
  });
});
