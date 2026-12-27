import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { ModelProportions, SubMeshPart } from '../types/gorilla';

interface WrestlerViewport3DProps {
  parts: SubMeshPart[];
  proportions: ModelProportions;
  selectedPartId: string | null;
  modelName?: string;
  sourcePath?: string | null;
}

export const WrestlerViewport3D: React.FC<WrestlerViewport3DProps> = ({
  parts,
  proportions,
  selectedPartId,
  modelName,
  sourcePath,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rigRef = useRef<{
    root: THREE.Group;
    objGroup: THREE.Group;
    camera: THREE.PerspectiveCamera;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 420;
    const height = container.clientHeight || 380;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#161616');

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(0, 1.15, 3.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const keyLight = new THREE.DirectionalLight(0xfff6ed, 1.15);
    keyLight.position.set(2.5, 4, 3);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x60cdff, 0.45);
    fillLight.position.set(-3, 2, -2);
    scene.add(fillLight);

    const grid = new THREE.GridHelper(4, 12, 0x333333, 0x242424);
    scene.add(grid);

    const root = new THREE.Group();
    const objGroup = new THREE.Group();
    root.add(objGroup);
    scene.add(root);

    rigRef.current = { root, objGroup, camera };

    let isDragging = false;
    let isPanning = false;
    let prevX = 0;
    let prevY = 0;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      isPanning = e.button === 2;
      prevX = e.clientX;
      prevY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      prevX = e.clientX;
      prevY = e.clientY;
      if (isPanning) {
        camera.position.x = Math.max(-2.5, Math.min(2.5, camera.position.x - dx * 0.005));
        camera.position.y = Math.max(0.2, Math.min(2.4, camera.position.y + dy * 0.005));
      } else {
        root.rotation.y += dx * 0.01;
        camera.position.y = Math.max(0.3, Math.min(2.4, camera.position.y - dy * 0.005));
      }
    };
    const onPointerUp = () => {
      isDragging = false;
      isPanning = false;
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camera.position.z = Math.max(1.4, Math.min(6.0, camera.position.z + e.deltaY * 0.002));
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('contextmenu', onContextMenu);
    dom.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.dispose();
    };
  }, []);

  const hasObjGeometry = parts.some((p) => p.geometry && p.geometry.positions.length > 0);
  const texturedParts = parts.filter((p) => p.previewTextureDataUrl);

  useEffect(() => {
    const rig = rigRef.current;
    if (!rig) return;

    while (rig.objGroup.children.length > 0) {
      const child = rig.objGroup.children.pop() as THREE.Mesh;
      child.geometry?.dispose();
    }

    if (!hasObjGeometry) {
      rig.objGroup.visible = false;
      return;
    }

    const loader = new THREE.TextureLoader();
    rig.objGroup.visible = true;
    const widthScale = (proportions.torsoBulk + proportions.shoulderWidth) * 0.5;
    rig.objGroup.scale.set(widthScale, 1, proportions.torsoBulk);

    for (const part of parts) {
      if (!part.geometry || part.geometry.positions.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(part.geometry.positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(part.geometry.normals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(part.geometry.uvs, 2));
      if (part.geometry.normals.every((n) => n === 0)) {
        geo.computeVertexNormals();
      }
      const mat = new THREE.MeshStandardMaterial({
        color: part.previewTextureDataUrl ? '#ffffff' : part.tintHex || '#cccccc',
        roughness: part.roughness,
        emissive: part.id === selectedPartId ? '#113344' : '#000000',
        side: THREE.DoubleSide,
      });
      if (part.previewTextureDataUrl) {
        const tex = loader.load(part.previewTextureDataUrl);
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.map = tex;
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = part.visible;
      if (part.category === 'head' || part.category === 'hair' || part.category === 'facial_hair' || part.category === 'masks') {
        mesh.scale.setScalar(proportions.headScale);
      }
      rig.objGroup.add(mesh);
    }

    // Auto-frame camera to fit the loaded 3D superstar cleanly
    const box = new THREE.Box3().setFromObject(rig.objGroup);
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const dist = Math.max(1.8, Math.min(5.2, Math.max(size.y, size.x) * 1.55));
      rig.camera.position.set(center.x, center.y + size.y * 0.05, center.z + dist);
      rig.camera.lookAt(center);
    }
  }, [hasObjGeometry, parts, proportions, selectedPartId]);

  return (
    <div className="relative rounded-xl overflow-hidden border border-white/[0.1] bg-[#161616]">
      <div ref={containerRef} className="w-full h-[360px] cursor-grab active:cursor-grabbing" />

      {!hasObjGeometry && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center pointer-events-none bg-black/45">
          <div className="max-w-md space-y-3">
            <div className="text-xs font-semibold text-[#60CDFF]">
              {modelName || 'No 3D Model Loaded'}
            </div>
            <p className="text-[11px] text-white/75 leading-relaxed">
              {sourcePath && sourcePath.toLowerCase().endsWith('.mcd')
                ? `Loaded ${parts.length} sub-mesh group(s) and ${texturedParts.length} extracted texture preview(s) from .mcd. Binary .mcd vertex/index decoding is not implemented in reference-schemas — open an exported .obj to preview 3D triangle geometry.`
                : 'Select an in-game Superstar above or click "Open .mcd / .obj" to inspect sub-meshes, extracted .dds textures, or 3D .obj geometry.'}
            </p>
            {texturedParts.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {texturedParts.slice(0, 6).map((tp) => (
                  <div
                    key={tp.id}
                    className="rounded-lg bg-[#1F1F1F] border border-white/10 p-1.5 w-16 text-center"
                  >
                    <img
                      src={tp.previewTextureDataUrl!}
                      alt={tp.name}
                      className="w-12 h-12 mx-auto rounded object-cover"
                    />
                    <div className="text-[9px] text-white/65 truncate mt-1">{tp.name}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between pointer-events-none">
        <span className="text-[10px] px-2.5 py-1 rounded-full bg-black/65 text-white/75">
          Drag to orbit • Right-drag to pan • Scroll to zoom
        </span>
        <span className="text-[10px] px-2.5 py-1 rounded-full bg-black/65 text-[#60CDFF]">
          Three.js Studio Viewport
        </span>
      </div>
    </div>
  );
};
