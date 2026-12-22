import {describe,expect,test} from "bun:test";
import {tvLiveContainRect} from "../src/lib/tv-live-framing";
describe("Live TV fullscreen framing",()=>{
 test("16:9 fills TV exactly",()=>expect(tvLiveContainRect(1280,720,1920,1080)).toEqual({left:0,top:0,width:1280,height:720}));
 test("4:3 is centered horizontally, with complete picture",()=>expect(tvLiveContainRect(1280,720,640,480)).toEqual({left:160,top:0,width:960,height:720}));
 test("wider picture has equal top and bottom bars",()=>expect(tvLiveContainRect(1280,720,1600,800)).toEqual({left:0,top:40,width:1280,height:640}));
 test("16:9 on narrower viewport is vertically centered without crop",()=>expect(tvLiveContainRect(1024,768,1920,1080)).toEqual({left:0,top:96,width:1024,height:576}));
 test("metadata unavailable keeps frame centered while waiting",()=>expect(tvLiveContainRect(1280,720,0,0)).toEqual({left:0,top:0,width:1280,height:720}));
});
