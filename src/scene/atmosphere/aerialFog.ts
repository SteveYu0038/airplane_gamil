/**
 * 空氣透視霧（V1）：在 three.js 內建霧（FogExp2）之上，為所有受霧影響的材質加上
 * 1. 依高度指數衰減的霾（低處與山谷較濃、高空較清澈）；
 * 2. 看向太陽方向時霧帶偏暖、偏亮的光暈。
 *
 * 作法：改寫 `ShaderChunk` 的四個霧片段，並把額外參數放進各 `ShaderLib` 與 `UniformsLib.fog` 的 uniform。
 * uniform 值使用共用的 Float32Array——three 複製 uniform 時對非 Vector／Color 的物件只複製參照，
 * 因此全部材質共用同一份陣列，每幀只需更新這裡一次（不需逐一走訪材質）。
 *
 * 沒有這些 uniform 的自訂 ShaderMaterial 會讀到 0（`fogAP.w = 0`），自動退回原本的 FogExp2 公式。
 *
 * 高度霧光學厚度（沿視線積分，密度 a·e^(−b·y)）：
 *   τ = a·e^(−b·y₀)·(1 − e^(−b·Δy)) / (b·r_y)，水平視線時退化為 a·e^(−b·y₀)·L
 * 參考：Quílez〈Better Fog〉（iquilezles.org，2010）的解析高度霧推導。
 */
import * as THREE from 'three';

/** [海平面霾密度 a（1/m）, 1/尺度高度 b（1/m）, 光暈強度, 啟用旗標] */
export const fogAP = new Float32Array([0, 0, 0, 0]);
/** 太陽方向（單位向量） */
export const fogSunDir = new Float32Array([0, 1, 0]);
/** 光暈顏色（場景線性亮度，與霧色相加） */
export const fogGlow = new Float32Array([0, 0, 0]);

/**
 * 發光點（加法混合）用的透光率：燈光隨霧減弱，不加上霧色。放在頂點著色器，
 * 材質要開 fog 並帶 UniformsLib.fog 與 fogAP；公式與下方的 fog_fragment 相同。
 */
export const FOG_EXTINCTION_GLSL = /* glsl */ `
#ifdef USE_FOG
	uniform vec4 fogAP;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
float fogExtinction( vec3 world, float depth ) {
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float keep = exp( - fogDensity * fogDensity * depth * depth );
	#else
		float keep = 1.0 - smoothstep( fogNear, fogFar, depth );
	#endif
	if ( fogAP.w > 0.5 ) {
		vec3 ray = world - cameraPosition;
		float bry = fogAP.y * ray.y;
		float path = length( ray ) * ( abs( bry ) > 1e-4 ? ( 1.0 - exp( - bry ) ) / bry : 1.0 );
		keep *= exp( - fogAP.x * exp( - fogAP.y * max( cameraPosition.y, 0.0 ) ) * path );
	}
	return keep;
#else
	return 1.0;
#endif
}
`;

let installed = false;

/** 安裝改寫後的霧片段與共用 uniform；在第一次繪製前呼叫一次（重複呼叫無作用） */
export function installAerialFog(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;

  chunks.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorldDir;
#endif
`;
  // 視線的世界方向向量：視圖矩陣為剛體變換，世界座標差 = Rᵀ · 視圖座標
  chunks.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogWorldDir = transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
#endif
`;
  chunks.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogWorldDir;
	uniform vec4 fogAP;
	uniform vec3 fogSunDir;
	uniform vec3 fogGlow;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;
  chunks.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	vec3 fogCol = fogColor;
	if ( fogAP.w > 0.5 ) {
		float fogL = length( vFogWorldDir );
		vec3 fogRd = vFogWorldDir / max( fogL, 1e-3 );
		float fogY0 = max( cameraPosition.y, 0.0 );
		float fogBry = fogAP.y * fogRd.y * fogL;
		float fogPath = abs( fogBry ) > 1e-4 ? ( 1.0 - exp( - fogBry ) ) / ( fogAP.y * fogRd.y ) : fogL;
		float fogTau = fogAP.x * exp( - fogAP.y * fogY0 ) * fogPath;
		fogFactor = 1.0 - ( 1.0 - fogFactor ) * exp( - fogTau );
		fogCol += fogGlow * pow( max( dot( fogRd, fogSunDir ), 0.0 ), 8.0 ) * fogAP.z;
	}
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, fogFactor );
#endif
`;

  const extra = () => ({
    fogAP: { value: fogAP },
    fogSunDir: { value: fogSunDir },
    fogGlow: { value: fogGlow },
  });
  Object.assign(THREE.UniformsLib.fog, extra());
  for (const shader of Object.values(THREE.ShaderLib)) {
    if (shader.uniforms && 'fogDensity' in shader.uniforms) Object.assign(shader.uniforms, extra());
  }
}

export interface AerialFogState {
  /** 海平面霾密度（1/m）；0 = 關閉高度霾 */
  hazeDensity: number;
  /** 霾的尺度高度（m） */
  scaleHeight: number;
  sunDir: THREE.Vector3;
  glow: THREE.Color;
  glowStrength: number;
}

export function setAerialFog(s: AerialFogState): void {
  fogAP[0] = s.hazeDensity;
  fogAP[1] = 1 / Math.max(1, s.scaleHeight);
  fogAP[2] = s.glowStrength;
  fogAP[3] = s.hazeDensity > 0 || s.glowStrength > 0 ? 1 : 0;
  fogSunDir[0] = s.sunDir.x;
  fogSunDir[1] = s.sunDir.y;
  fogSunDir[2] = s.sunDir.z;
  fogGlow[0] = s.glow.r;
  fogGlow[1] = s.glow.g;
  fogGlow[2] = s.glow.b;
}

/**
 * CPU 端的霧化比例（與著色器相同公式），供測試與 HUD／能見度相關邏輯使用。
 * @param camY 相機高度（m）
 * @param dx/dy/dz 由相機指向目標的世界座標差（m）
 */
export function aerialFogFactor(
  camY: number,
  dx: number,
  dy: number,
  dz: number,
  fogDensity: number,
  hazeDensity: number,
  scaleHeight: number
): number {
  const L = Math.hypot(dx, dy, dz);
  let f = 1 - Math.exp(-fogDensity * fogDensity * L * L);
  if (hazeDensity <= 0) return f;
  const b = 1 / Math.max(1, scaleHeight);
  const ry = L > 1e-3 ? dy / L : 0;
  const bry = b * ry * L;
  const path = Math.abs(bry) > 1e-4 ? (1 - Math.exp(-bry)) / (b * ry) : L;
  const tau = hazeDensity * Math.exp(-b * Math.max(camY, 0)) * path;
  f = 1 - (1 - f) * Math.exp(-tau);
  return f;
}
