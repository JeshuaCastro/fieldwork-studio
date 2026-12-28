import { expect, it } from "vite-plus/test";
import { postIdOf, postProblem } from "./posting.ts";

it("takes a post's link or its id, and leaves anything else as typed", () => {
  const id = "7412345678901234567";
  expect(postIdOf("tiktok", ` https://www.tiktok.com/@atlas/video/${id}?lang=en `)).toBe(id);
  expect(postIdOf("instagram", "https://www.instagram.com/atlas/reel/DAtl-as_1/")).toBe(
    "DAtl-as_1",
  );
  expect(postIdOf("youtube", "https://youtube.com/shorts/abc_123-XYZ")).toBe("abc_123-XYZ");
  for (const path of ["reel/123456", "watch/?v=123456", "inrotation/videos/a-title/123456/"])
    expect(postIdOf("facebook", "https://www.facebook.com/" + path)).toBe("123456");
  expect(postIdOf("youtube", "https://youtu.be/abc?t=2")).toBe("abc");
  expect(postIdOf("youtube", "https://www.youtube.com/watch?v=abc")).toBe("abc");
  expect(postIdOf("tiktok", "https://evil.example/video/1")).toBe("https://evil.example/video/1");
  expect(postIdOf("meta_ads", "23850001")).toBe("23850001");
});

it("asks for every choice the platform leaves to a person", () => {
  const post = { caption: "", settings: {}, seconds: 20 };
  expect(postProblem("instagram", post)).toBeNull();
  expect(postProblem("tiktok", post)).toBe("privacy");
  const mine = { ...post, settings: { privacy: "SELF_ONLY" } };
  expect(postProblem("tiktok", mine)).toBeNull();
  expect(postProblem("tiktok", { ...mine, privacy: ["PUBLIC_TO_EVERYONE"] })).toBe("privacy");
  expect(postProblem("tiktok", { ...mine, maxSeconds: 10 })).toEqual({ tooLong: 10 });
  expect(
    postProblem("tiktok", { ...post, settings: { ...mine.settings, paidPartnership: true } }),
  ).toBe("commercial_private");
  const video = { privacy: "public", title: "Ridge lamp" };
  expect(postProblem("youtube", { ...post, settings: video })).toBe("kids");
  expect(
    postProblem("youtube", { ...post, settings: { ...video, madeForKids: false } }),
  ).toBeNull();
});
