import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { mediaHttpsCopy } from "@/lib/i18n/creator-desk";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { RemoteVideoPlayer } from "./media-center";

afterEach(()=>{localStorage.clear();vi.restoreAllMocks();});
function mount() {
  localStorage.setItem("incommon:language","en");
  const view=render(<RemoteVideoPlayer preferencesReady autoplay="never" dataSaver={false} videoSpeed={1.5} captions setVideoSpeed={()=>undefined}/>);
  fireEvent.click(screen.getByText("Video player"));
  const video=screen.getByLabelText("Video URL");
  const track=screen.getByLabelText("Captions file URL (WebVTT)");
  const load=(videoUrl:string, captionsUrl:string)=>{
    fireEvent.change(video,{target:{value:videoUrl}});fireEvent.change(track,{target:{value:captionsUrl}});
    fireEvent.submit(video.closest("form")!);
  };
  return {...view,load,video,track};
}

it("only assigns parsed HTTPS video and captions URLs after an explicit load",()=>{
  const network=vi.spyOn(window,"fetch").mockRejectedValue(new Error("unexpected scripted fetch"));
  const view=mount();
  fireEvent.change(view.video,{target:{value:"https://media.example.test/movie.webm"}});
  fireEvent.change(view.track,{target:{value:"https://media.example.test/movie.vtt"}});
  expect(view.container.querySelector("video, track")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Load video"}));
  const video=view.container.querySelector("video")!;
  const track=view.container.querySelector("track")!;
  expect(video).toHaveAttribute("src","https://media.example.test/movie.webm");
  expect(video).toHaveAttribute("crossorigin","anonymous");
  expect(video.playbackRate).toBe(1.5);
  expect(track).toHaveAttribute("src","https://media.example.test/movie.vtt");
  expect(network).not.toHaveBeenCalled();
  view.unmount();
  expect(video).not.toHaveAttribute("src");
  expect(track).not.toHaveAttribute("src");
});
it.each(["http://media.example.test/movie.vtt","file:///tmp/fixture.vtt","data:text/plain,fixture","blob:https://example.test/fixture","https://fixture:placeholder@example.test/movie.vtt","<strong>caption</strong>"])(
  "rejects a disallowed caption source without displaying markup or keeping an earlier loaded source (%s)", (url)=>{
    const view=mount();
    view.load("https://media.example.test/movie.webm","https://media.example.test/movie.vtt");
    expect(view.container.querySelector("track")).not.toBeNull();
    view.load("https://media.example.test/movie.webm",url);
    expect(screen.getByRole("alert")).toHaveTextContent(mediaHttpsCopy("en"));
    expect(view.container.querySelector("video,track,strong,iframe,object,embed")).toBeNull();
  });
it("does not interpret an unsupported video URL as content, but supports ordinary HTTPS video without captions",()=>{
  const view=mount();
  view.load("data:text/plain,fixture","");
  expect(screen.getByRole("alert")).toHaveTextContent(mediaHttpsCopy("en"));
  expect(view.container.querySelector("video")).toBeNull();
  view.load("https://media.example.test/movie.webm","");
  expect(view.container.querySelector("video")).toHaveAttribute("src","https://media.example.test/movie.webm");
  expect(view.container.querySelector("track")).toBeNull();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
it("localizes invalid remote media guidance in every supported locale",()=>{
  for (const language of SUPPORTED_LANGUAGES) expect(mediaHttpsCopy(language).trim()).not.toBe("");
});
