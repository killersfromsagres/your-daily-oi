package com.zangflix.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.UiModeManager;
import android.content.res.Configuration;
import android.media.AudioManager;
import android.view.KeyEvent;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebSettings;

public final class MainActivity extends Activity {
  private WebView web;
  private boolean tvEdition;
  private static final String TV_RUNTIME_VERSION = BuildConfig.TV_EDITION ? BuildConfig.VERSION_NAME : "2.9.3";
  private View customView;
  private int previousOrientation;
  private int previousSystemUi;
  private int previousWindowFlags;
  private WebChromeClient.CustomViewCallback customCallback;
  private static final String HOME = "https://zangflix.lovable.app/";
  private static final String TV_HOME = "https://zangflix.lovable.app/tv-home?zf-tv-app=androidtv&tvVersion=293";
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    UiModeManager mode=(UiModeManager)getSystemService(UI_MODE_SERVICE);
    boolean television=BuildConfig.TV_EDITION || (mode!=null && mode.getCurrentModeType()==Configuration.UI_MODE_TYPE_TELEVISION);
    setVolumeControlStream(AudioManager.STREAM_MUSIC);
    tvEdition=television;
    if(television){
      setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
      // Immersive system chrome is only enabled for the television flavor.
      // CSS theater mode can now use the TV's entire physical display area.
      getWindow().getDecorView().setSystemUiVisibility(
          View.SYSTEM_UI_FLAG_FULLSCREEN
          | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
          | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
          | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
    web = new WebView(this);
    web.setFocusable(true);web.setFocusableInTouchMode(true);web.requestFocus();
    web.setBackgroundColor(television ? 0xff111111 : 0xff090a10);
    web.getSettings().setJavaScriptEnabled(true);
    // Clear cached HTML only when the TV APK upgrades. Keep viewing progress.
    if(television && !TV_RUNTIME_VERSION.equals(getPreferences(0).getString("tvRuntimeCacheVersion",""))){
      web.clearCache(true);
      getPreferences(0).edit().putString("tvRuntimeCacheVersion",TV_RUNTIME_VERSION).apply();
    }
    web.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
    web.getSettings().setSupportZoom(false);
    web.getSettings().setBuiltInZoomControls(false);
    web.getSettings().setLoadWithOverviewMode(true);
    web.getSettings().setUseWideViewPort(true);
    // Identify the actual installed Android APK, not a Chrome PWA shortcut.
    web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " ZangFlixAndroid/2.0" + (television?" ZangFlixTV/"+TV_RUNTIME_VERSION:""));
    web.getSettings().setDomStorageEnabled(true);
    web.getSettings().setMediaPlaybackRequiresUserGesture(false);
    web.getSettings().setAllowFileAccess(false);
    web.getSettings().setAllowContentAccess(false);
    web.setWebViewClient(new WebViewClient() {
      @Override public void onPageCommitVisible(WebView view, String url) {
        super.onPageCommitVisible(view,url);
        ensureNativeTvVideo(view);
      }
      @Override public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view,url);
        ensureNativeTvVideo(view);
      }
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if(tvEdition && request.isForMainFrame() && "zangflix".equals(uri.getScheme()) && "exit".equals(uri.getHost())){
          Uri current=Uri.parse(view.getUrl()==null?"":view.getUrl());
          if("https".equals(current.getScheme()) && "zangflix.lovable.app".equals(current.getHost()) && "/tv-home".equals(current.getPath()))finish();
          return true;
        }
        if ("https".equals(uri.getScheme()) && "zangflix.lovable.app".equals(uri.getHost())) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) {}
        return true;
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public void onShowCustomView(View view, CustomViewCallback callback) {
        if (customView != null) { callback.onCustomViewHidden(); return; }
        previousOrientation = getRequestedOrientation();
        previousSystemUi = getWindow().getDecorView().getSystemUiVisibility();
        previousWindowFlags = getWindow().getAttributes().flags;
        customView = view; customCallback = callback;
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
          | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        setContentView(view);
      }
      @Override public void onHideCustomView() {
        if (customView == null) return;
        customView = null; setContentView(web);
        setRequestedOrientation(previousOrientation);
        getWindow().setFlags(previousWindowFlags, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setSystemUiVisibility(previousSystemUi);
        if (customCallback != null) customCallback.onCustomViewHidden();
        customCallback = null;
      }
    });
    setContentView(web);
    // Bypass a stale launch document without clearing local storage or cached assets.
    web.loadUrl(television ? TV_HOME + "&zf-launch=" + System.currentTimeMillis() : HOME);
  }
  /**
   * Keep the decoded WebView video surface visible even when an older hosted
   * UI still contains an HQ canvas or filter. The style is scoped to VOD
   * inside the TV edition, never to the mobile APK or external web origins.
   * The hosted player independently disables the GPU copies and ranks sources.
   */
  private void ensureNativeTvVideo(WebView view) {
    if (!tvEdition || web != view || isFinishing() || view.getUrl() == null) return;
    Uri current = Uri.parse(view.getUrl());
    if (!"https".equals(current.getScheme()) || !"zangflix.lovable.app".equals(current.getHost())) return;
    String js = "(function(){if(location.origin!=='https://zangflix.lovable.app'||!document.documentElement)return;"
      + "var id='zf-native-tv-video-293';if(document.getElementById(id))return;"
      + "var s=document.createElement('style');s.id=id;"
      + "s.textContent='.ydo-player-container video.ydo-player-video{opacity:1!important;visibility:visible!important;filter:none!important;-webkit-filter:none!important;transform:none!important;transition:none!important;will-change:auto!important;background:#000!important}.ydo-player-container canvas.ydo-hq-canvas{display:none!important}.ydo-player-container .ydo-controls-wrapper,.ydo-player-container .ydo-controls,.ydo-player-container .ydo-player-overlay{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}';"
      + "(document.head||document.documentElement).appendChild(s);})()";
    try { view.evaluateJavascript(js,null); } catch (Exception ignored) {}
  }
  @Override public void onBackPressed() {
    if (customView != null) { web.getWebChromeClient().onHideCustomView(); return; }
    if(web==null){super.onBackPressed();return;}
    // Let the visible dialog/player consume Back before leaving its page.
    web.evaluateJavascript("document.dispatchEvent(new KeyboardEvent('keydown',{key:'BrowserBack',bubbles:true,cancelable:true}))", result -> {
      if("false".equals(result))return;
      if(web==null||isFinishing())return;
      Uri current=Uri.parse(web.getUrl()==null?"":web.getUrl());
      if(tvEdition && "/tv-home".equals(current.getPath())){
        new AlertDialog.Builder(this).setTitle("Sair do Zangflix?").setMessage("Deseja fechar o aplicativo?")
          .setNegativeButton("Continuar assistindo",null).setPositiveButton("Sair",(dialog,which)->finish()).show();
      }else if(web.canGoBack())web.goBack();else finish();
    });
  }
  @Override public boolean dispatchKeyEvent(KeyEvent event){
    String key=null;
    if(event.getKeyCode()==KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)key="MediaPlayPause";
    else if(event.getKeyCode()==KeyEvent.KEYCODE_MEDIA_PLAY)key="MediaPlay";
    else if(event.getKeyCode()==KeyEvent.KEYCODE_MEDIA_PAUSE || event.getKeyCode()==KeyEvent.KEYCODE_MEDIA_STOP)key="MediaPause";
    if(key!=null && web!=null){
      if(event.getAction()==KeyEvent.ACTION_DOWN && event.getRepeatCount()==0)
        web.evaluateJavascript("document.dispatchEvent(new KeyboardEvent('keydown',{key:'"+key+"',bubbles:true,cancelable:true}))",null);
      return true;
    }
    return super.dispatchKeyEvent(event);
  }
  @Override protected void onPause(){
    if(web!=null){web.evaluateJavascript("document.querySelectorAll('video').forEach(v=>v.pause())",null);web.onPause();}
    super.onPause();
  }
  @Override protected void onResume(){
    super.onResume();
    if(web!=null){
      web.onResume();
      if(tvEdition){
        ensureNativeTvVideo(web);
        web.evaluateJavascript("window.dispatchEvent(new Event('zf-tv-resume'))",null);
      }
    }
  }
  @Override protected void onDestroy() { if (web != null) { web.destroy(); web = null; } super.onDestroy(); }
}
