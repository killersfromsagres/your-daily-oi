import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),"utf8");
describe("Direct TV app download",()=>{
 test("download button links the official TV release, not the mobile package or guide",()=>{
  const component=read("../src/components/layout/InstallAppButton.tsx");
  expect(component).toContain('releases/download/tv-latest/ZANG-FLIX-TV.apk');
  expect(component).toContain('className="zf-header-apk zf-tv-apk-download"');
  expect(component).toContain('href={TV_APK_URL}');
  expect(component).toContain('Baixar TV');
  expect(component).toContain('href={ANDROID_APK_URL}');
  expect(component).toContain('href="/tv-app"');
 });
 test("uses the existing site-only download toolbar",()=>{
  const component=read("../src/components/layout/InstallAppButton.tsx");
  expect(component).toContain('platform === "checking" || platform === "installed"');
  expect(read("../src/components/layout/Header.tsx")).toContain('<InstallAppButton />');
  expect(read("../src/styles/reference-glass-dock.css")).toContain('.zf-tv-apk-download span');
 });
});
