import { useState, useEffect, useRef } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Video, VideoOff, RotateCw, ZoomIn, ZoomOut, Webcam, Radio, Eye, Monitor, Bot } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useKinesisWebRTC } from '@/hooks/useKinesisWebRTC';
import { KvsConfigForm, loadConfig } from '@/components/KvsConfigForm';
import type { KvsConfig } from '@/hooks/useKinesisWebRTC';
import { useGameServer } from '@/hooks/useGameServer';
import { useAuth } from '@/hooks/useAuth';

interface CameraViewerProps {
  title?: string;
}

type DeviceRole = 'robot' | 'consumer';
type CameraMode = 'robot' | 'webcam' | 'viewer';

export const CameraViewer = ({ title = "Robot Camera" }: CameraViewerProps) => {
  const [isRecording, setIsRecording] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [isConnected, setIsConnected] = useState(false);
  const { guestRole } = useAuth();
  const initialRole: DeviceRole = guestRole === 'operator' ? 'consumer' : 'robot';
  const [deviceRole, setDeviceRole] = useState<DeviceRole>(initialRole);
  const [cameraMode, setCameraMode] = useState<CameraMode>(initialRole === 'consumer' ? 'viewer' : 'robot');
  const [kvsConfig, setKvsConfig] = useState<KvsConfig>(loadConfig);
  const { setKvsHandshakePayload, receivedKvsHandshake, clearReceivedKvsHandshake } = useGameServer();

  const {
    isStreaming,
    isViewing,
    error: kinesisError,
    signedUrl,
    availableCameras,
    selectedDeviceId,
    localVideoRef,
    remoteVideoRef,
    enumerateCameras,
    selectCamera,
    startStreaming,
    stopStreaming,
    startViewing,
    stopViewing,
    setSignedUrl,
    startRobotIPCamStreaming,
  } = useKinesisWebRTC(kvsConfig, (iceServers) => {
    setKvsConfig((prev) => {
      const next = { ...prev, iceServers };
      try { localStorage.setItem('kvs-config', JSON.stringify(next)); } catch {}
      return next;
    });
  });

  const divRef = useRef<HTMLDivElement>(null);
  // Robot/master: publish KVS handshake payload (iceServers + signedUrl) so it
  // is sent to any consumer that connects via AddBuddyRequest.
  useEffect(() => {
    if (deviceRole === 'robot' && isStreaming && signedUrl && kvsConfig.iceServers?.length) {
      setKvsHandshakePayload({ iceServers: kvsConfig.iceServers, signedUrl });
    } else {
      setKvsHandshakePayload(null);
    }
  }, [deviceRole, isStreaming, signedUrl, kvsConfig.iceServers, setKvsHandshakePayload]);

  // Consumer: when a handshake is received from the robot, merge into kvsConfig.
  useEffect(() => {
    if (!receivedKvsHandshake) return;
    if (deviceRole !== 'consumer') return;
    setKvsConfig((prev) => {
      const next = { ...prev, iceServers: receivedKvsHandshake.iceServers };
      try { localStorage.setItem('kvs-config', JSON.stringify(next)); } catch {}
      return next;
    });
    setSignedUrl(receivedKvsHandshake.signedUrl);
    clearReceivedKvsHandshake();
  }, [receivedKvsHandshake, deviceRole, setSignedUrl, clearReceivedKvsHandshake]);

  useEffect(() => {
    if (cameraMode === 'webcam') {
      enumerateCameras();
    }
  }, [cameraMode, enumerateCameras]);

  const handleZoomIn = () => setZoom(prev => Math.min(prev + 0.1, 3));
  const handleZoomOut = () => setZoom(prev => Math.max(prev - 0.1, 0.5));
  const handleResetView = () => setZoom(1);

  const handleRobotPlay = async () => {
    setIsRecording(!isRecording);
    setIsConnected((isConnected) => !isConnected);
  };

  const handleWebcamToggle = async () => {
    if (isStreaming) {
      stopStreaming();
    } else {
      await startStreaming(selectedDeviceId || undefined);
    }
  };

  const handleViewerToggle = async () => {
    if (isViewing) {
      stopViewing();
    } else {
      await startViewing(signedUrl || undefined);
    }
  };

  const switchMode = (mode: CameraMode) => {
    if (isStreaming) stopStreaming();
    if (isViewing) stopViewing();
    if (isConnected) { setIsConnected(false); setIsRecording(false); }
    setCameraMode(mode);
  };

  const handleRoleToggle = (checked: boolean) => {
    const newRole: DeviceRole = checked ? 'consumer' : 'robot';
    // Clean up everything when switching roles
    if (isStreaming) stopStreaming();
    if (isViewing) stopViewing();
    if (isConnected) { setIsConnected(false); setIsRecording(false); }
    setDeviceRole(newRole);
    setCameraMode(newRole === 'robot' ? 'robot' : 'viewer');
  };

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isReady, setIsReady] = useState(false);

  // 1. Hold the created MediaStream in state so changes pass down to hooks
  const [stream, setStream] = useState<MediaStream | null>(null);

  useEffect(() => {

     // Only run logic when the conditional div is actually rendered
     if (isConnected && divRef.current) {
      console.log('The div is now mounted in the DOM:', divRef.current);
      // You can safely access divRef.current or child elements here
    }

    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;
    let capturedStream: MediaStream | null = null;

    const drawFrame = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
        }

        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        // Create the stream once, then update state to pass it into useWebRtcPublisher
        if (!capturedStream) {
          capturedStream = canvas.captureStream(24);
          setStream(capturedStream);
        }
      }
      animationFrameId = requestAnimationFrame(drawFrame);
    };

    const handleLoad = () => {
      animationFrameId = requestAnimationFrame(drawFrame);
    };

    img.addEventListener('load', handleLoad);
    if (img.complete && img.naturalWidth > 0) handleLoad();

    setIsReady(true);
    return () => {
      img.removeEventListener('load', handleLoad);
      cancelAnimationFrame(animationFrameId);
      capturedStream?.getTracks().forEach((track) => track.stop());
      setStream(null);
    };
  }, [isConnected]);

  useEffect(() => {
    if (stream) {
      startRobotIPCamStreaming(stream);
    }
  }, [stream]);

  const isActive = cameraMode === 'robot' ? isConnected : cameraMode === 'webcam' ? isStreaming : isViewing;

  const [error, setError] = useState<string | null>(null);

  return (
    <Card className="h-fit w-full max-w-full overflow-hidden p-3 sm:p-4">
      <div className="mb-4 min-w-0 space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="font-medium">{title}</h3>
          <Badge variant={isActive ? "default" : "secondary"} className="text-xs">
            {isActive ? "LIVE" : "OFFLINE"}
          </Badge>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1 overflow-hidden">
          {/* Role toggle */}
          <div className="flex items-center gap-1.5 mr-2">
            <Bot className="w-3.5 h-3.5 text-muted-foreground" />
            <Switch
              checked={deviceRole === 'consumer'}
              onCheckedChange={handleRoleToggle}
              className="scale-75"
            />
            <Monitor className="w-3.5 h-3.5 text-muted-foreground" />
          </div>

          <div className="w-px h-5 bg-border mx-1" />

          {/* Robot role: robot camera + webcam master modes */}
          {deviceRole === 'robot' && (
            <>
              <Button variant={cameraMode === 'robot' ? 'default' : 'ghost'} size="sm" onClick={() => switchMode('robot')} title="Robot Camera">
                <Video className="w-4 h-4" />
              </Button>
              <Button variant={cameraMode === 'webcam' ? 'default' : 'ghost'} size="sm" onClick={() => switchMode('webcam')} title="Webcam to Kinesis">
                <Webcam className="w-4 h-4" />
              </Button>
              <div className="w-px h-5 bg-border mx-1" />
              {cameraMode === 'robot' && (
                <Button variant="ghost" size="sm" onClick={handleRobotPlay} className={isRecording ? "text-destructive" : ""}>
                  {isRecording ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                </Button>
              )}
              {cameraMode === 'webcam' && (
                <Button variant="ghost" size="sm" onClick={handleWebcamToggle} className={isStreaming ? "text-destructive" : ""}>
                  <Radio className="w-4 h-4" />
                </Button>
              )}
            </>
          )}

          {/* Consumer role: viewer mode */}
          {deviceRole === 'consumer' && (
            <Button variant="ghost" size="sm" onClick={handleViewerToggle} className={isViewing ? "text-destructive" : ""}>
              <Eye className="w-4 h-4" />
            </Button>
          )}

          <Button variant="ghost" size="sm" onClick={handleResetView}>
            <RotateCw className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="sm" onClick={handleZoomOut}>
            <ZoomOut className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="sm" onClick={handleZoomIn}>
            <ZoomIn className="w-4 h-4" />
          </Button>
          <KvsConfigForm config={kvsConfig} onChange={setKvsConfig} signedUrl={signedUrl} onSignedUrlChange={setSignedUrl} isConsumer={deviceRole === 'consumer'} />
        </div>
      </div>

      {/* Webcam camera selector */}
      {cameraMode === 'webcam' && availableCameras.length > 0 && (
        <div className="mb-3 min-w-0 max-w-full overflow-hidden">
          <Select value={selectedDeviceId || ''} onValueChange={(val) => selectCamera(val)}>
            <SelectTrigger className="h-8 w-full max-w-full text-xs">
              <SelectValue placeholder="Select webcam..." />
            </SelectTrigger>
            <SelectContent>
              {availableCameras.map((cam) => (
                <SelectItem key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || `Camera ${cam.deviceId.slice(0, 8)}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Kinesis error */}
      {kinesisError && (cameraMode === 'webcam' || cameraMode === 'viewer') && (
        <div className="mb-3 text-xs text-destructive bg-destructive/10 rounded p-2">
          {kinesisError}
        </div>
      )}

      <div className="relative bg-muted rounded-lg overflow-hidden aspect-video">
        {/* ─── Viewer mode ─── */}
        {cameraMode === 'viewer' ? (
          isViewing ? (
            <div className="w-full h-full relative" style={{ transform: `scale(${zoom})` }}>
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="absolute top-2 left-2 text-xs text-primary font-mono">
                <div className="flex items-center gap-1">
                  <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                  Viewing KVS Stream
                </div>
              </div>
              <div className="absolute bottom-2 right-2 text-xs text-muted-foreground font-mono">
                ZOOM: {zoom.toFixed(1)}x
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground">
              <div className="text-center">
                <Eye className="w-12 h-12 mx-auto mb-2 opacity-50" />
                <p className="text-sm">Click the eye icon to connect as viewer</p>
              </div>
            </div>
          )
        ) : cameraMode === 'webcam' ? (
          /* ─── Webcam mode ─── */
          isStreaming ? (
            <div className="w-full h-full relative" style={{ transform: `scale(${zoom})` }}>
              <video ref={localVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
              <div className="absolute top-2 left-2 text-xs text-primary font-mono">
                <div className="flex items-center gap-1">
                  <div className="w-2 h-2 bg-destructive rounded-full animate-pulse" />
                  Streaming to Kinesis
                </div>
              </div>
              <div className="absolute bottom-2 right-2 text-xs text-muted-foreground font-mono">
                ZOOM: {zoom.toFixed(1)}x
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground">
              <div className="text-center">
                <Webcam className="w-12 h-12 mx-auto mb-2 opacity-50" />
                <p className="text-sm">Select a camera and click stream</p>
              </div>
            </div>
          )
        ) : (
          /* ─── Robot camera mode ─── */
          isConnected ? (
          
          <div ref={divRef} className="w-full h-full bg-gradient-to-br from-background to-muted flex items-center justify-center relative" style={{ transform: `scale(${zoom})` }}>
          <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900">
            {/* <img id="stream" src="http://10.0.0.182:81/stream" className="w-full h-full object-cover" /> */}
            <img
               id="stream"
               ref={imgRef}
              //  src="http://10.0.0.182:81/stream"
               src="http://192.168.1.125:81/stream"
               crossOrigin="anonymous"
               alt="MJPEG Source"
               onError={() => setError('Failed to load MJPEG stream. Check CORS or stream URL.')}
              // style={{ display: 'none' }}
              className="w-full h-full object-cover"
           /> 
              {/* Hidden canvas used to generate the MediaStream */}
              <canvas ref={canvasRef} style={{ display: 'none' }} />

            <div className="absolute top-2 left-2 text-xs text-primary font-mono">
              {isRecording && (
                <div className="flex items-center gap-1">
                  <div className="w-2 h-2 bg-destructive rounded-full animate-pulse" />
                  Streaming
                </div>
              )}
            </div>
            <div className="absolute bottom-2 right-2 text-xs text-muted-foreground font-mono">
              ZOOM: {zoom.toFixed(1)}x
            </div>
          </div>
        </div>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground">
              <div className="text-center">
                <VideoOff className="w-12 h-12 mx-auto mb-2 opacity-50" />
                <p className="text-sm">Camera Offline</p>
              </div>
            </div>
          )
        )}
      </div>
    </Card>
  );
};
