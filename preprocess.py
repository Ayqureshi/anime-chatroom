import os
import librosa
import soundfile as sf
import numpy as np
from pathlib import Path
from tqdm import tqdm

# Configuration
INPUT_FOLDER = r"C:\Users\epica\Downloads\final_audio"  # Your audio folder
OUTPUT_FOLDER = r"C:\Users\epica\Downloads\final_audio_processed"  # Output folder
TARGET_SR = 48000  # Target sample rate (48kHz for RVC)
TARGET_LOUDNESS = -16.0  # Target loudness in LUFS

def normalize_audio(audio, target_loudness=-16.0):
    """Normalize audio to target loudness"""
    # Calculate RMS
    rms = np.sqrt(np.mean(audio**2))
    
    if rms == 0:
        return audio
    
    # Convert target loudness to linear scale (approximate)
    target_rms = 10 ** (target_loudness / 20)
    
    # Normalize
    normalized = audio * (target_rms / rms)
    
    # Prevent clipping
    max_val = np.abs(normalized).max()
    if max_val > 0.95:
        normalized = normalized * (0.95 / max_val)
    
    return normalized

def remove_silence(audio, sr, top_db=30):
    """Remove leading and trailing silence"""
    # Trim silence
    trimmed, _ = librosa.effects.trim(audio, top_db=top_db)
    return trimmed

def process_audio_file(input_path, output_path, target_sr=48000):
    """Process a single audio file"""
    try:
        # Load audio
        audio, sr = librosa.load(input_path, sr=None, mono=False)
        
        # Convert to mono if stereo
        if audio.ndim > 1:
            audio = librosa.to_mono(audio)
        
        # Resample if needed
        if sr != target_sr:
            audio = librosa.resample(audio, orig_sr=sr, target_sr=target_sr)
        
        # Remove silence
        audio = remove_silence(audio, target_sr)
        
        # Normalize loudness
        audio = normalize_audio(audio, TARGET_LOUDNESS)
        
        # Save processed audio
        sf.write(output_path, audio, target_sr, subtype='PCM_16')
        
        return True, None
    
    except Exception as e:
        return False, str(e)

def main():
    """Main preprocessing function"""
    # Create output folder
    os.makedirs(OUTPUT_FOLDER, exist_ok=True)
    
    # Get all WAV files
    input_path = Path(INPUT_FOLDER)
    audio_files = list(input_path.glob("*.wav"))
    
    if not audio_files:
        print(f"No WAV files found in {INPUT_FOLDER}")
        return
    
    print(f"Found {len(audio_files)} audio files")
    print(f"Processing audio files...")
    print(f"Output folder: {OUTPUT_FOLDER}")
    print(f"Target sample rate: {TARGET_SR} Hz")
    print(f"Target loudness: {TARGET_LOUDNESS} LUFS")
    print("-" * 50)
    
    # Process each file
    success_count = 0
    failed_files = []
    
    for audio_file in tqdm(audio_files, desc="Processing"):
        output_path = os.path.join(OUTPUT_FOLDER, audio_file.name)
        success, error = process_audio_file(str(audio_file), output_path, TARGET_SR)
        
        if success:
            success_count += 1
        else:
            failed_files.append((audio_file.name, error))
    
    # Print summary
    print("\n" + "=" * 50)
    print("PREPROCESSING COMPLETE")
    print("=" * 50)
    print(f"Successfully processed: {success_count}/{len(audio_files)} files")
    
    if failed_files:
        print(f"\nFailed files ({len(failed_files)}):")
        for filename, error in failed_files:
            print(f"  - {filename}: {error}")
    
    # Calculate total duration
    total_duration = 0
    for audio_file in Path(OUTPUT_FOLDER).glob("*.wav"):
        try:
            audio, sr = librosa.load(str(audio_file), sr=None)
            total_duration += len(audio) / sr
        except:
            pass
    
    print(f"\nTotal dataset duration: {total_duration/60:.2f} minutes")
    print(f"Output folder: {OUTPUT_FOLDER}")
    print("\nYour dataset is ready for RVC training!")

if __name__ == "__main__":
    main()